import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { buildCaptionCues, detectSpeechWindow, drawCaptionOnCanvas } from './captions';
import type { UploadedClip } from './types';

export const OUTPUT_WIDTH = 1080;
export const OUTPUT_HEIGHT = 1920;
export const OUTPUT_FPS = 24;
const NARRATION_LEAD_IN_SECONDS = 0.25;

export interface ComposeProgress {
  stage: 'preparing' | 'video' | 'audio' | 'finalizing';
  percent: number;
  message: string;
}

export interface ComposeResult {
  blob: Blob;
  url: string;
  duration: number;
  width: number;
  height: number;
  sizeBytes: number;
}

export function checkMp4Support(): { supported: boolean; reason?: string } {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return {
      supported: false,
      reason:
        'This browser does not support MP4 video making (WebCodecs). Please open this link in Android Chrome.',
    };
  }
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return {
      supported: false,
      reason:
        'This browser does not support audio encoding (WebCodecs). Please open this link in Android Chrome.',
    };
  }
  return { supported: true };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function readClipMetadata(file: File): Promise<UploadedClip> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Could not read video file.')), 15000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('This video file could not be read. Try an MP4 or WebM clip.'));
      };
    });

    const duration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    return {
      file,
      url,
      duration,
      width: video.videoWidth || 1080,
      height: video.videoHeight || 1920,
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

async function loadVideoElement(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = url;

  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('Timed out loading video clip.')), 20000);
    const done = () => {
      window.clearTimeout(timeout);
      resolve();
    };
    if (video.readyState >= 2) {
      done();
      return;
    }
    video.onloadeddata = done;
    video.onerror = () => {
      window.clearTimeout(timeout);
      reject(new Error('Could not load one of your video clips.'));
    };
  });

  return video;
}

async function seekVideo(video: HTMLVideoElement, targetTime: number): Promise<void> {
  const safeDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
  const clamped = Math.max(0, Math.min(targetTime, Math.max(0, safeDuration - 0.04)));

  if (Math.abs(video.currentTime - clamped) < 0.005 && video.readyState >= 2) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', finish);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 400);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = clamped;
    } catch {
      finish();
    }
  });
}

function drawCoverFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  targetW: number,
  targetH: number,
) {
  const vw = video.videoWidth || targetW;
  const vh = video.videoHeight || targetH;
  const targetRatio = targetW / targetH;
  const srcRatio = vw / vh;

  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (srcRatio > targetRatio) {
    // Wider than 9:16: crop left & right evenly.
    sw = vh * targetRatio;
    sx = (vw - sw) / 2;
  } else {
    // Taller than 9:16: crop top & bottom evenly.
    sh = vw / targetRatio;
    sy = (vh - sh) / 2;
  }

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
}

async function pickSupportedVideoConfig(): Promise<VideoEncoderConfig> {
  // H.264 Level 4.0/4.2 codecs support 1080x1920 cleanly.
  const codecs = [
    'avc1.64002a',
    'avc1.4d002a',
    'avc1.42002a',
    'avc1.640028',
    'avc1.4d0028',
    'avc1.420028',
  ];
  const accelerations: HardwareAcceleration[] = ['no-preference', 'prefer-hardware', 'prefer-software'];

  for (const hardwareAcceleration of accelerations) {
    for (const codec of codecs) {
      const config: VideoEncoderConfig = {
        codec,
        width: OUTPUT_WIDTH,
        height: OUTPUT_HEIGHT,
        bitrate: 5_000_000,
        framerate: OUTPUT_FPS,
        hardwareAcceleration,
        avc: { format: 'avc' },
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support.supported) {
          return support.config ?? config;
        }
      } catch {
        // Try next codec candidate.
      }
    }
  }

  throw new Error(
    'Your browser could not start an MP4 H.264 encoder for 1080x1920. Try updating Android Chrome.',
  );
}

async function pickSupportedAudioConfig(): Promise<{
  encoderConfig: AudioEncoderConfig;
  muxerCodec: 'aac' | 'opus';
  sampleRate: number;
  channels: number;
}> {
  const candidates: Array<{
    muxerCodec: 'aac' | 'opus';
    codec: string;
    sampleRate: number;
    channels: number;
    bitrate: number;
  }> = [
    { muxerCodec: 'aac', codec: 'mp4a.40.2', sampleRate: 48000, channels: 1, bitrate: 128_000 },
    { muxerCodec: 'aac', codec: 'mp4a.40.2', sampleRate: 48000, channels: 2, bitrate: 128_000 },
    { muxerCodec: 'aac', codec: 'mp4a.40.2', sampleRate: 44100, channels: 1, bitrate: 128_000 },
    { muxerCodec: 'opus', codec: 'opus', sampleRate: 48000, channels: 1, bitrate: 128_000 },
  ];

  for (const c of candidates) {
    const encoderConfig: AudioEncoderConfig = {
      codec: c.codec,
      sampleRate: c.sampleRate,
      numberOfChannels: c.channels,
      bitrate: c.bitrate,
    };
    try {
      const support = await AudioEncoder.isConfigSupported(encoderConfig);
      if (support.supported) {
        return {
          encoderConfig: support.config ?? encoderConfig,
          muxerCodec: c.muxerCodec,
          sampleRate: c.sampleRate,
          channels: c.channels,
        };
      }
    } catch {
      // Try next audio codec candidate.
    }
  }

  throw new Error('Your browser could not start an MP4 audio encoder. Try Android Chrome.');
}

async function decodeAndResampleNarration(
  narrationBlob: Blob,
  targetSampleRate: number,
  targetChannels: number,
  leadInSeconds: number,
  totalDurationSeconds: number,
): Promise<{
  resampled: AudioBuffer;
  speechStart: number;
  speechEnd: number;
  narrationDuration: number;
}> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    const raw = await narrationBlob.arrayBuffer();
    decoded = await ctx.decodeAudioData(raw.slice(0));
  } finally {
    await ctx.close().catch(() => {});
  }

  const { start: speechStart, end: speechEnd } = detectSpeechWindow(decoded);
  const finalDuration = Math.max(totalDurationSeconds, decoded.duration + leadInSeconds + 0.4);
  const totalFrames = Math.ceil(finalDuration * targetSampleRate);

  const offline = new OfflineAudioContext(targetChannels, totalFrames, targetSampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(leadInSeconds);
  const resampled = await offline.startRendering();

  return {
    resampled,
    speechStart,
    speechEnd,
    narrationDuration: decoded.duration,
  };
}

export async function composeShortMp4(options: {
  clips: [UploadedClip, UploadedClip, UploadedClip];
  narrationBlob: Blob;
  narrationText: string;
  showCaptions: boolean;
  trimToNarration: boolean;
  onProgress?: (progress: ComposeProgress) => void;
  signal?: AbortSignal;
}): Promise<ComposeResult> {
  const support = checkMp4Support();
  if (!support.supported) {
    throw new Error(support.reason);
  }

  const report = (stage: ComposeProgress['stage'], percent: number, message: string) => {
    options.onProgress?.({ stage, percent: Math.round(percent), message });
  };

  const checkAborted = () => {
    if (options.signal?.aborted) {
      throw new Error('Video creation was canceled.');
    }
  };

  report('preparing', 2, 'Getting your 3 clips and voice ready...');
  const [videoConfig, audioChoice] = await Promise.all([
    pickSupportedVideoConfig(),
    pickSupportedAudioConfig(),
  ]);
  checkAborted();

  // Wait briefly for web fonts (Fredoka/Nunito) so canvas captions render cleanly.
  if (document.fonts?.ready) {
    await Promise.race([document.fonts.ready, sleep(1200)]);
  }

  const videoEls: HTMLVideoElement[] = [];
  try {
    for (let i = 0; i < options.clips.length; i++) {
      checkAborted();
      report('preparing', 4 + i * 2, `Loading clip ${i + 1} of 3...`);
      videoEls.push(await loadVideoElement(options.clips[i].url));
    }

    const clipDurations = videoEls.map((v, i) =>
      Number.isFinite(v.duration) && v.duration > 0.2 ? v.duration : options.clips[i].duration || 15,
    );
    const clipsTotalDuration = clipDurations.reduce((sum, d) => sum + d, 0);

    report('preparing', 10, 'Reading your voice audio...');
    const prelimAudio = await decodeAndResampleNarration(
      options.narrationBlob,
      audioChoice.sampleRate,
      audioChoice.channels,
      NARRATION_LEAD_IN_SECONDS,
      clipsTotalDuration,
    );
    checkAborted();

    const narrationEnd = NARRATION_LEAD_IN_SECONDS + prelimAudio.narrationDuration;
    let totalDuration = Math.max(clipsTotalDuration, narrationEnd + 0.5);
    if (options.trimToNarration && clipsTotalDuration > narrationEnd + 1.0) {
      totalDuration = narrationEnd + 0.9;
    }

    const finalAudio =
      Math.abs(prelimAudio.resampled.duration - totalDuration) > 0.5
        ? await decodeAndResampleNarration(
            options.narrationBlob,
            audioChoice.sampleRate,
            audioChoice.channels,
            NARRATION_LEAD_IN_SECONDS,
            totalDuration,
          )
        : prelimAudio;

    const cues = options.showCaptions
      ? buildCaptionCues(
          options.narrationText,
          NARRATION_LEAD_IN_SECONDS,
          finalAudio.speechStart,
          finalAudio.speechEnd,
        )
      : [];

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: 'avc',
        width: OUTPUT_WIDTH,
        height: OUTPUT_HEIGHT,
      },
      audio: {
        codec: audioChoice.muxerCodec,
        numberOfChannels: audioChoice.channels,
        sampleRate: audioChoice.sampleRate,
      },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    let encoderError: Error | null = null;

    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoEncoder.configure(videoConfig);

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        muxer.addAudioChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure(audioChoice.encoderConfig);

    // Prepare 1080x1920 offscreen canvas for compositing clips + captions.
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT_WIDTH;
    canvas.height = OUTPUT_HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not start video drawing canvas.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const totalFrames = Math.max(1, Math.round(totalDuration * OUTPUT_FPS));
    const frameDurationUs = Math.round(1_000_000 / OUTPUT_FPS);

    // Build clip timeline segments.
    const segments: Array<{ video: HTMLVideoElement; start: number; end: number; duration: number }> = [];
    let tCursor = 0;
    for (let i = 0; i < videoEls.length; i++) {
      const dur = clipDurations[i];
      segments.push({ video: videoEls[i], start: tCursor, end: tCursor + dur, duration: dur });
      tCursor += dur;
    }

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      checkAborted();
      if (encoderError) throw encoderError;

      const currentTime = frameIdx / OUTPUT_FPS;

      // Pick which clip covers currentTime (hold final clip frame if narration extends slightly past).
      let seg = segments[segments.length - 1];
      let localTime = seg.duration;
      for (const s of segments) {
        if (currentTime < s.end) {
          seg = s;
          localTime = currentTime - s.start;
          break;
        }
      }

      await seekVideo(seg.video, localTime);
      drawCoverFrame(ctx, seg.video, OUTPUT_WIDTH, OUTPUT_HEIGHT);

      if (options.showCaptions) {
        drawCaptionOnCanvas(ctx, cues, currentTime, OUTPUT_WIDTH, OUTPUT_HEIGHT);
      }

      // Apply backpressure so mobile RAM stays low.
      while (videoEncoder.encodeQueueSize > 6) {
        if (encoderError) throw encoderError;
        await sleep(10);
      }

      const timestampUs = frameIdx * frameDurationUs;
      const frame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      const isKeyFrame = frameIdx % (OUTPUT_FPS * 2) === 0;
      videoEncoder.encode(frame, { keyFrame: isKeyFrame });
      frame.close();

      if (frameIdx % 6 === 0 || frameIdx === totalFrames - 1) {
        const pct = 12 + ((frameIdx + 1) / totalFrames) * 72;
        report(
          'video',
          pct,
          `Joining clips & captions (${frameIdx + 1} / ${totalFrames} frames)...`,
        );
        // Yield briefly to keep Android browser responsive.
        await sleep(0);
      }
    }

    checkAborted();
    report('audio', 86, 'Adding voice narration...');

    const audioBuffer = finalAudio.resampled;
    const chunkSamples = 1024;
    const totalSamples = Math.min(
      audioBuffer.length,
      Math.ceil(totalDuration * audioChoice.sampleRate),
    );

    for (let offset = 0; offset < totalSamples; offset += chunkSamples) {
      checkAborted();
      if (encoderError) throw encoderError;

      const frameCount = Math.min(chunkSamples, totalSamples - offset);
      const planar = new Float32Array(frameCount * audioChoice.channels);
      for (let ch = 0; ch < audioChoice.channels; ch++) {
        const src = audioBuffer.getChannelData(Math.min(ch, audioBuffer.numberOfChannels - 1));
        planar.set(src.subarray(offset, offset + frameCount), ch * frameCount);
      }

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: audioChoice.sampleRate,
        numberOfFrames: frameCount,
        numberOfChannels: audioChoice.channels,
        timestamp: Math.round((offset / audioChoice.sampleRate) * 1_000_000),
        data: planar,
      });

      while (audioEncoder.encodeQueueSize > 16) {
        await sleep(5);
      }
      audioEncoder.encode(audioData);
      audioData.close();
    }

    report('finalizing', 94, 'Finishing your 1080×1920 MP4 file...');
    await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
    if (encoderError) throw encoderError;

    videoEncoder.close();
    audioEncoder.close();
    muxer.finalize();

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    report('finalizing', 100, 'Your MP4 video is ready!');
    return {
      blob,
      url,
      duration: totalDuration,
      width: OUTPUT_WIDTH,
      height: OUTPUT_HEIGHT,
      sizeBytes: blob.size,
    };
  } finally {
    for (const v of videoEls) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  }
}
