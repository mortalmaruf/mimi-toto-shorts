import type { CaptionCue } from './types';

/**
 * Finds where spoken audio starts and ends in a decoded AudioBuffer
 * so captions align closely to the actual voice instead of leading/trailing silence.
 */
export function detectSpeechWindow(audioBuffer: AudioBuffer): { start: number; end: number } {
  const channel = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const duration = audioBuffer.duration;
  if (channel.length === 0 || duration <= 0) {
    return { start: 0, end: duration };
  }

  const windowSize = Math.max(1, Math.floor(sampleRate * 0.02)); // 20ms RMS windows
  let maxRms = 0;
  const rmsValues: number[] = [];

  for (let i = 0; i < channel.length; i += windowSize) {
    let sum = 0;
    const end = Math.min(channel.length, i + windowSize);
    for (let j = i; j < end; j++) {
      const s = channel[j];
      sum += s * s;
    }
    const rms = Math.sqrt(sum / Math.max(1, end - i));
    rmsValues.push(rms);
    if (rms > maxRms) maxRms = rms;
  }

  if (maxRms < 0.002) {
    return { start: 0, end: duration };
  }

  const threshold = maxRms * 0.06;
  let firstIdx = 0;
  let lastIdx = rmsValues.length - 1;

  for (let i = 0; i < rmsValues.length; i++) {
    if (rmsValues[i] >= threshold) {
      firstIdx = i;
      break;
    }
  }
  for (let i = rmsValues.length - 1; i >= 0; i--) {
    if (rmsValues[i] >= threshold) {
      lastIdx = i;
      break;
    }
  }

  const start = Math.max(0, firstIdx * 0.02 - 0.04);
  const end = Math.min(duration, (lastIdx + 1) * 0.02 + 0.08);
  if (end - start < 0.4) {
    return { start: 0, end: duration };
  }
  return { start, end };
}

function estimateWordWeight(word: string): number {
  const letters = word.replace(/[^a-zA-Z0-9]/g, '').length;
  let weight = Math.max(2, letters) + 1.4;
  if (/[.!?]$/.test(word)) weight += 4.2;
  else if (/[,;:]$/.test(word)) weight += 2.2;
  return weight;
}

/**
 * Splits narration text into big, punchy 2-4 word caption cues for kids' Shorts.
 */
export function buildCaptionCues(
  narrationText: string,
  narrationOffsetSeconds: number,
  speechStart: number,
  speechEnd: number,
): CaptionCue[] {
  const rawWords = narrationText
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  if (rawWords.length === 0) return [];

  const chunks: string[][] = [];
  let current: string[] = [];
  let currentChars = 0;

  for (let i = 0; i < rawWords.length; i++) {
    const word = rawWords[i];
    const wouldBeChars = currentChars + (current.length > 0 ? 1 : 0) + word.length;
    const hitHardPunct = current.length > 0 && /[.!?]$/.test(current[current.length - 1]);
    const hitSoftPunct = current.length >= 2 && /[,;:]$/.test(current[current.length - 1]);

    if (
      current.length > 0 &&
      (hitHardPunct || hitSoftPunct || current.length >= 4 || wouldBeChars > 22)
    ) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }

    current.push(word);
    currentChars += (current.length > 1 ? 1 : 0) + word.length;
  }

  if (current.length > 0) {
    // Avoid leaving a lonely 1-word orphan if the previous chunk is short.
    if (
      current.length === 1 &&
      chunks.length > 0 &&
      chunks[chunks.length - 1].length <= 3 &&
      !/[.!?]$/.test(chunks[chunks.length - 1][chunks[chunks.length - 1].length - 1])
    ) {
      chunks[chunks.length - 1].push(current[0]);
    } else {
      chunks.push(current);
    }
  }

  const weights = chunks.map((chunk) =>
    chunk.reduce((sum, w) => sum + estimateWordWeight(w), 0),
  );
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  const activeDuration = Math.max(0.5, speechEnd - speechStart);

  let cursor = narrationOffsetSeconds + speechStart;
  return chunks.map((words, idx) => {
    const duration = (weights[idx] / totalWeight) * activeDuration;
    const startTime = cursor;
    const endTime = cursor + duration;
    cursor = endTime;
    return {
      text: words.join(' '),
      words,
      startTime,
      endTime,
    };
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/**
 * Draws large, kid-friendly, high-contrast captions positioned inside the
 * YouTube Shorts safe zone (well above bottom buttons and title text).
 */
export function drawCaptionOnCanvas(
  ctx: CanvasRenderingContext2D,
  cues: CaptionCue[],
  currentTime: number,
  canvasWidth: number,
  canvasHeight: number,
): void {
  const activeCue = cues.find(
    (cue) => currentTime >= cue.startTime && currentTime <= cue.endTime,
  );
  if (!activeCue) return;

  const progress = Math.max(
    0,
    Math.min(
      0.999,
      (currentTime - activeCue.startTime) /
        Math.max(0.05, activeCue.endTime - activeCue.startTime),
    ),
  );

  // Determine which word in the current phrase is highlighted.
  const wordWeights = activeCue.words.map((w) => Math.max(2, w.length));
  const totalWordWeight = wordWeights.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  let activeWordIdx = activeCue.words.length - 1;
  for (let i = 0; i < wordWeights.length; i++) {
    acc += wordWeights[i] / totalWordWeight;
    if (progress <= acc) {
      activeWordIdx = i;
      break;
    }
  }

  ctx.save();

  const maxBoxWidth = canvasWidth * 0.84; // Safe left/right margin for Shorts UI
  let fontSize = Math.round(canvasWidth * 0.068); // ~73px at 1080w
  const fontFamily = '"Fredoka", "Nunito", ui-rounded, system-ui, -apple-system, sans-serif';

  // Wrap words into at most 2 large lines.
  let lines: Array<Array<{ word: string; idx: number }>> = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    ctx.font = `800 ${fontSize}px ${fontFamily}`;
    lines = [];
    let currentLine: Array<{ word: string; idx: number }> = [];
    let currentWidth = 0;
    const spaceWidth = ctx.measureText(' ').width;

    for (let i = 0; i < activeCue.words.length; i++) {
      const word = activeCue.words[i];
      const wWidth = ctx.measureText(word).width;
      const nextWidth = currentLine.length === 0 ? wWidth : currentWidth + spaceWidth + wWidth;

      if (currentLine.length > 0 && nextWidth > maxBoxWidth - 64) {
        lines.push(currentLine);
        currentLine = [{ word, idx: i }];
        currentWidth = wWidth;
      } else {
        currentLine.push({ word, idx: i });
        currentWidth = nextWidth;
      }
    }
    if (currentLine.length > 0) lines.push(currentLine);

    if (lines.length <= 2) break;
    fontSize -= 6;
  }

  ctx.font = `800 ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const lineHeight = Math.round(fontSize * 1.24);
  const spaceWidth = ctx.measureText(' ').width;
  const lineWidths = lines.map((line) =>
    line.reduce(
      (sum, item, idx) => sum + ctx.measureText(item.word).width + (idx > 0 ? spaceWidth : 0),
      0,
    ),
  );

  const widestLine = Math.max(...lineWidths, 180);
  const padX = 40;
  const padY = 26;
  const boxWidth = Math.min(maxBoxWidth + 24, widestLine + padX * 2);
  const boxHeight = lines.length * lineHeight + padY * 2;

  // Position cleanly in lower-middle safe zone (~73% down, above Shorts bottom bar).
  const centerX = canvasWidth / 2;
  const boxY = Math.round(canvasHeight * 0.72 - boxHeight / 2);
  const boxX = Math.round(centerX - boxWidth / 2);

  // Soft warm dark pill behind captions for maximum readability.
  ctx.fillStyle = 'rgba(24, 18, 14, 0.76)';
  drawRoundedRect(ctx, boxX, boxY, boxWidth, boxHeight, 34);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 245, 220, 0.28)';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Draw each word with thick outline and yellow active-word highlight.
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(10, Math.round(fontSize * 0.19));
  ctx.strokeStyle = '#1B120B';

  lines.forEach((line, lineIdx) => {
    const lineW = lineWidths[lineIdx];
    let x = centerX - lineW / 2;
    const y = boxY + padY + lineHeight * (lineIdx + 0.5);

    line.forEach((item, wordPos) => {
      if (wordPos > 0) x += spaceWidth;
      ctx.strokeText(item.word, x, y);
      ctx.fillStyle = item.idx === activeWordIdx ? '#FDE047' : '#FFFFFF';
      ctx.fillText(item.word, x, y);
      x += ctx.measureText(item.word).width;
    });
  });

  ctx.restore();
}
