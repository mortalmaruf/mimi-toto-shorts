import type { EpisodeData, EpisodeScene, NarrationAudio } from './types';

export const STORY_MODELS = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
export const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;

// Locked voice & style so every single episode has the exact same friendly narrator voice.
export const LOCKED_VOICE_NAME = 'Sulafat';
export const LOCKED_VOICE_STYLE =
  'warm, gentle, cheerful kids storybook narrator, clear simple English pronunciation, friendly unhurried pace';

const STORY_ENDPOINT = 'https://generativelanguage.googleapis.com/v1/interactions';
const TTS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

const EPISODE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Short catchy kid-friendly YouTube Shorts title under 65 characters.',
    },
    description: {
      type: 'string',
      description: '1 to 2 simple friendly sentences describing this Mimi and Toto episode.',
    },
    hashtags: {
      type: 'array',
      items: { type: 'string' },
      description: '6 kid-friendly YouTube Shorts hashtags starting with #.',
    },
    scenes: {
      type: 'array',
      description: 'Exactly 3 scenes: beginning, middle, and happy ending.',
      items: {
        type: 'object',
        properties: {
          sceneNumber: { type: 'integer', description: '1, 2, or 3' },
          narration: {
            type: 'string',
            description: 'Simple English voiceover line for this scene (about 25 to 30 words).',
          },
          videoPrompt: {
            type: 'string',
            description:
              'Detailed visual prompt for a 15-second vertical 9:16 animated video clip with Mimi (curious orange bunny with a blue scarf) and Toto (kind baby turtle with a red cap), no speech, no text.',
          },
        },
        required: ['sceneNumber', 'narration', 'videoPrompt'],
      },
    },
  },
  required: ['title', 'description', 'hashtags', 'scenes'],
};

const STORY_SYSTEM_INSTRUCTION = `You write wholesome, joyful kids' YouTube Shorts episodes (ages 3 to 7) starring two consistent characters:
1. Mimi: a curious little orange bunny with soft floppy ears, big bright eyes, and a cozy blue knitted scarf.
2. Toto: a kind baby green turtle with a smooth round shell and a cute red baseball cap.

STRICT RULES:
- Total narration across all 3 scenes combined MUST be between 70 and 90 words (aim for 78 to 84 words total, roughly 26 to 28 words per scene).
- Use very simple, cheerful, easy-to-read English sentences. No scary themes. Every episode teaches kindness, curiosity, sharing, or wonder.
- Write exactly 3 scenes:
  - Scene 1: Mimi and Toto notice something curious or fun.
  - Scene 2: They explore, try together, or help each other.
  - Scene 3: Happy, heartwarming discovery or celebration.
- For each scene's videoPrompt:
  - Describe clear, charming visual action matching that scene's narration in a bright, warm 3D storybook cartoon animation style.
  - Always include Mimi's exact look ("curious orange bunny wearing a blue scarf") and Toto's exact look ("kind baby green turtle wearing a red cap") so AI video tools keep the characters consistent across all 3 clips.
  - Explicitly state: "15-second vertical 9:16 video, cozy bright 3D kids cartoon animation, smooth gentle camera motion, expressive silent acting, no speech, no talking mouths, no on-screen text, no subtitles, no watermark."
- Return valid JSON matching the schema only.`;

interface InteractionContentPart {
  type?: string;
  text?: string;
  data?: string;
  mime_type?: string;
}

interface InteractionStep {
  type?: string;
  content?: InteractionContentPart[];
}

interface InteractionResponse {
  id?: string;
  status?: string;
  steps?: InteractionStep[];
  outputs?: InteractionContentPart[];
  error?: { message?: string; code?: number };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function extractErrorMessage(status: number, bodyText: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    detail = typeof errObj?.message === 'string' ? errObj.message : '';
  } catch {
    detail = '';
  }

  if (status === 400 && /api key/i.test(detail)) {
    return 'Your Gemini API key is not valid. Please check it and save it again.';
  }
  if (status === 401 || status === 403) {
    return 'Your Gemini API key was rejected. Check that it is active in Google AI Studio.';
  }
  if (status === 429) {
    return 'You hit the free Gemini limit for this minute. Wait 30 seconds and try again.';
  }
  if (status >= 500) {
    return 'Google Gemini is busy right now. Please tap again in a few seconds.';
  }
  return detail || `Gemini request failed (status ${status}). Please try again.`;
}

function shouldFallbackModel(status: number, bodyText: string): boolean {
  if (status === 404 || status === 503) return true;
  if (status === 400 && /model.*not found|not supported|unknown model/i.test(bodyText)) {
    return true;
  }
  if (status === 429) return true;
  return false;
}

function extractOutputText(data: InteractionResponse): string {
  const stepParts = (data.steps ?? [])
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? []);

  const texts = stepParts
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string);

  if (texts.length > 0) {
    return texts.join('').trim();
  }

  const outputTexts = (data.outputs ?? [])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string);

  return outputTexts.join('').trim();
}

function extractOutputAudio(data: InteractionResponse): { base64: string; mimeType: string } | null {
  const stepParts = (data.steps ?? [])
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? []);

  const audioParts = stepParts.filter(
    (part) => part.type === 'audio' && typeof part.data === 'string' && part.data.length > 0,
  );
  const lastAudio = audioParts[audioParts.length - 1];
  if (lastAudio?.data) {
    return {
      base64: lastAudio.data,
      mimeType: lastAudio.mime_type || 'audio/wav',
    };
  }

  const fallbackAudio = (data.outputs ?? []).find(
    (part) => part.type === 'audio' && typeof part.data === 'string' && part.data.length > 0,
  );
  if (fallbackAudio?.data) {
    return {
      base64: fallbackAudio.data,
      mimeType: fallbackAudio.mime_type || 'audio/wav',
    };
  }

  return null;
}

function ensurePromptConstraints(prompt: string): string {
  const clean = prompt.trim();
  const additions: string[] = [];
  if (!/15[\s-]?sec/i.test(clean)) additions.push('15 seconds');
  if (!/9:16/i.test(clean)) additions.push('vertical 9:16');
  if (!/no speech/i.test(clean)) additions.push('no speech');
  if (!/no (on-screen )?text/i.test(clean)) additions.push('no text');
  if (additions.length === 0) return clean;
  return `${clean.replace(/[.\s]+$/, '')}. ${additions.join(', ')}.`;
}

function normalizeHashtags(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string')
    : [];
  const cleaned = list
    .map((tag) => tag.trim().replace(/\s+/g, ''))
    .filter(Boolean)
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));

  const defaults = ['#Shorts', '#KidsStories', '#MimiAndToto'];
  for (const d of defaults) {
    if (!cleaned.some((item) => item.toLowerCase() === d.toLowerCase())) {
      cleaned.push(d);
    }
  }
  return cleaned.slice(0, 8);
}

export async function generateEpisode(
  apiKey: string,
  options: { theme?: string; recentTitles?: string[] } = {},
): Promise<EpisodeData> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('Please paste and save your Gemini API key first.');
  }

  const themeHint = options.theme?.trim()
    ? `Story idea to use: "${options.theme.trim()}".`
    : 'Pick a fresh, charming everyday adventure for young kids (garden, park, rainy puddle, rainbow, kite, treehouse, butterfly, starry sky, baking, music, etc.).';

  const avoidHint =
    options.recentTitles && options.recentTitles.length > 0
      ? `Do NOT repeat these recent episode titles or plots: ${options.recentTitles.join('; ')}.`
      : '';

  const userPrompt = [
    'Create one brand-new kids YouTube Shorts episode starring Mimi (curious orange bunny with a blue scarf) and Toto (kind baby turtle with a red cap).',
    themeHint,
    avoidHint,
    'Remember: total narration across all 3 scenes MUST be 70 to 90 words of very simple English. Each of the 3 video prompts must be 15 seconds, vertical 9:16, no speech, and no text.',
  ]
    .filter(Boolean)
    .join('\n');

  let lastError = 'Could not create a story right now. Please try again.';

  for (const model of STORY_MODELS) {
    let response: Response;
    try {
      response = await fetch(STORY_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': trimmedKey,
        },
        body: JSON.stringify({
          model,
          system_instruction: STORY_SYSTEM_INSTRUCTION,
          input: userPrompt,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: EPISODE_JSON_SCHEMA,
          },
        }),
      });
    } catch {
      throw new Error('Could not reach Google Gemini. Check your phone internet connection.');
    }

    const bodyText = await response.text();
    if (!response.ok) {
      lastError = extractErrorMessage(response.status, bodyText);
      if (shouldFallbackModel(response.status, bodyText)) {
        continue;
      }
      throw new Error(lastError);
    }

    let interaction: InteractionResponse;
    try {
      interaction = JSON.parse(bodyText) as InteractionResponse;
    } catch {
      throw new Error('Gemini returned an unreadable response. Please tap "New episode" again.');
    }

    const rawJson = extractOutputText(interaction);
    if (!rawJson) {
      lastError = 'Gemini returned an empty story. Please tap "New episode" again.';
      continue;
    }

    let parsed: {
      title?: string;
      description?: string;
      hashtags?: string[];
      scenes?: Array<{ sceneNumber?: number; narration?: string; videoPrompt?: string }>;
    };

    try {
      const cleanedJson = rawJson.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      parsed = JSON.parse(cleanedJson);
    } catch {
      lastError = 'Story format was not complete. Please tap "New episode" again.';
      continue;
    }

    if (!Array.isArray(parsed.scenes) || parsed.scenes.length < 3) {
      lastError = 'Story did not include all 3 scenes. Please tap "New episode" again.';
      continue;
    }

    const scenes: [EpisodeScene, EpisodeScene, EpisodeScene] = [
      {
        sceneNumber: 1,
        narration: String(parsed.scenes[0]?.narration ?? '').trim(),
        videoPrompt: ensurePromptConstraints(String(parsed.scenes[0]?.videoPrompt ?? '')),
      },
      {
        sceneNumber: 2,
        narration: String(parsed.scenes[1]?.narration ?? '').trim(),
        videoPrompt: ensurePromptConstraints(String(parsed.scenes[1]?.videoPrompt ?? '')),
      },
      {
        sceneNumber: 3,
        narration: String(parsed.scenes[2]?.narration ?? '').trim(),
        videoPrompt: ensurePromptConstraints(String(parsed.scenes[2]?.videoPrompt ?? '')),
      },
    ];

    const fullNarration = scenes.map((s) => s.narration).filter(Boolean).join(' ');

    return {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      createdAt: new Date().toISOString(),
      title: String(parsed.title ?? 'Mimi and Toto Adventure').trim(),
      description: String(
        parsed.description ?? 'Join Mimi the bunny and Toto the baby turtle on a sweet little adventure!',
      ).trim(),
      hashtags: normalizeHashtags(parsed.hashtags),
      scenes,
      fullNarration,
      wordCount: countWords(fullNarration),
      modelUsed: model,
    };
  }

  throw new Error(lastError);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function wrapPcmAsWav(pcmBytes: Uint8Array, sampleRate = 24000, channels = 1, bitsPerSample = 16): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.byteLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, pcmBytes.byteLength, true);

  const wav = new Uint8Array(44 + pcmBytes.byteLength);
  wav.set(new Uint8Array(header), 0);
  wav.set(pcmBytes, 44);
  return wav;
}

async function measureAudioDuration(blob: Blob): Promise<number> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const buffer = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(buffer.slice(0));
    return decoded.duration;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function generateNarrationAudio(
  apiKey: string,
  narrationText: string,
): Promise<NarrationAudio> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('Please paste and save your Gemini API key first.');
  }

  const cleanText = narrationText.trim();
  if (!cleanText) {
    throw new Error('Write or generate a story first before making the voice.');
  }

  let lastError = 'Could not make the voice right now. Please try again.';

  for (const model of TTS_MODELS) {
    let response: Response;
    try {
      response = await fetch(TTS_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': trimmedKey,
        },
        body: JSON.stringify({
          model,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: cleanText,
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style: LOCKED_VOICE_STYLE,
                    },
                  ],
                },
              ],
            },
          ],
          response_format: {
            type: 'audio',
          },
          generation_config: {
            speech_config: [{ voice: LOCKED_VOICE_NAME }],
          },
        }),
      });
    } catch {
      throw new Error('Could not reach Google Gemini. Check your phone internet connection.');
    }

    const bodyText = await response.text();
    if (!response.ok) {
      lastError = extractErrorMessage(response.status, bodyText);
      if (shouldFallbackModel(response.status, bodyText)) {
        continue;
      }
      throw new Error(lastError);
    }

    let interaction: InteractionResponse;
    try {
      interaction = JSON.parse(bodyText) as InteractionResponse;
    } catch {
      throw new Error('Gemini returned an unreadable audio response. Please try again.');
    }

    const extracted = extractOutputAudio(interaction);
    if (!extracted) {
      lastError = 'Gemini did not return audio. Please tap the voice button again.';
      continue;
    }

    let audioBytes = base64ToUint8Array(extracted.base64);
    let mimeType = extracted.mimeType;

    // Ensure a playable WAV container if headerless PCM is ever returned.
    const isRiff =
      audioBytes.length >= 4 &&
      audioBytes[0] === 0x52 &&
      audioBytes[1] === 0x49 &&
      audioBytes[2] === 0x46 &&
      audioBytes[3] === 0x46;

    if (!isRiff && /l16|pcm/i.test(mimeType)) {
      const rateMatch = /rate=(\d+)/i.exec(mimeType);
      const rate = rateMatch ? Number(rateMatch[1]) : 24000;
      audioBytes = wrapPcmAsWav(audioBytes, rate, 1, 16);
      mimeType = 'audio/wav';
    } else if (isRiff) {
      mimeType = 'audio/wav';
    }

    const blob = new Blob([audioBytes.slice().buffer], { type: mimeType });
    const duration = await measureAudioDuration(blob);
    const url = URL.createObjectURL(blob);

    return {
      blob,
      url,
      duration,
      mimeType,
      voice: LOCKED_VOICE_NAME,
      modelUsed: model,
    };
  }

  throw new Error(lastError);
}
