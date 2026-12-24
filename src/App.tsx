import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  KeyRound,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { CopyButton } from './components/CopyButton';
import { MascotHeader } from './components/MascotHeader';
import {
  countWords,
  generateEpisode,
  generateNarrationAudio,
  LOCKED_VOICE_NAME,
} from './lib/gemini';
import {
  checkMp4Support,
  composeShortMp4,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  readClipMetadata,
  type ComposeProgress,
  type ComposeResult,
} from './lib/mp4Composer';
import {
  clearApiKey,
  getRecentTitles,
  getSavedApiKey,
  getSavedEpisode,
  rememberEpisodeTitle,
  saveApiKey,
  saveEpisode,
} from './lib/storage';
import type { EpisodeData, NarrationAudio, UploadedClip } from './lib/types';

function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function formatSizeMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function makeSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'episode'
  );
}

export default function App() {
  // API key (stored ONLY on this device in localStorage)
  const [apiKey, setApiKey] = useState<string>(() => getSavedApiKey());
  const [keyDraft, setKeyDraft] = useState<string>(() => getSavedApiKey());
  const [showKey, setShowKey] = useState(false);
  const [keyEditorOpen, setKeyEditorOpen] = useState<boolean>(() => !getSavedApiKey());

  // Step 1: Story & prompts
  const [themeIdea, setThemeIdea] = useState('');
  const [episode, setEpisode] = useState<EpisodeData | null>(() => getSavedEpisode());
  const [narrationDraft, setNarrationDraft] = useState<string>(
    () => getSavedEpisode()?.fullNarration ?? '',
  );
  const [storyLoading, setStoryLoading] = useState(false);
  const [storyError, setStoryError] = useState('');

  // Step 2: 3 uploaded video clips
  const [clips, setClips] = useState<[UploadedClip | null, UploadedClip | null, UploadedClip | null]>([
    null,
    null,
    null,
  ]);
  const [clipErrors, setClipErrors] = useState<[string, string, string]>(['', '', '']);

  // Step 3: Gemini TTS narration
  const [narrationAudio, setNarrationAudio] = useState<NarrationAudio | null>(null);
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsError, setTtsError] = useState('');

  // Step 4: 1080x1920 MP4 export
  const [showCaptions, setShowCaptions] = useState(true);
  const [trimToNarration, setTrimToNarration] = useState(false);
  const [composing, setComposing] = useState(false);
  const [progress, setProgress] = useState<ComposeProgress | null>(null);
  const [composeError, setComposeError] = useState('');
  const [mp4Result, setMp4Result] = useState<ComposeResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const mp4Support = useMemo(() => checkMp4Support(), []);
  const narrationWordCount = useMemo(() => countWords(narrationDraft), [narrationDraft]);
  const uploadedClipCount = clips.filter(Boolean).length;
  const allClipsReady = uploadedClipCount === 3;

  // Clean up object URLs on unmount.
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const audioRef = useRef(narrationAudio);
  audioRef.current = narrationAudio;
  const mp4Ref = useRef(mp4Result);
  mp4Ref.current = mp4Result;

  useEffect(() => {
    return () => {
      clipsRef.current.forEach((c) => c && URL.revokeObjectURL(c.url));
      if (audioRef.current) URL.revokeObjectURL(audioRef.current.url);
      if (mp4Ref.current) URL.revokeObjectURL(mp4Ref.current.url);
    };
  }, []);

  const handleSaveKey = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = keyDraft.trim();
    if (!cleaned) return;
    saveApiKey(cleaned);
    setApiKey(cleaned);
    setKeyEditorOpen(false);
    setStoryError('');
    setTtsError('');
  };

  const handleClearKey = () => {
    clearApiKey();
    setApiKey('');
    setKeyDraft('');
    setKeyEditorOpen(true);
  };

  const handleNewEpisode = async () => {
    if (!apiKey) {
      setKeyEditorOpen(true);
      setStoryError('First paste your Gemini API key in the box above and tap Save.');
      return;
    }

    setStoryLoading(true);
    setStoryError('');
    try {
      const nextEpisode = await generateEpisode(apiKey, {
        theme: themeIdea,
        recentTitles: getRecentTitles(),
      });
      setEpisode(nextEpisode);
      setNarrationDraft(nextEpisode.fullNarration);
      saveEpisode(nextEpisode);
      rememberEpisodeTitle(nextEpisode.title);

      // Clear old narration & final video because the story changed.
      if (narrationAudio) {
        URL.revokeObjectURL(narrationAudio.url);
        setNarrationAudio(null);
      }
      if (mp4Result) {
        URL.revokeObjectURL(mp4Result.url);
        setMp4Result(null);
      }
    } catch (err) {
      setStoryError(err instanceof Error ? err.message : 'Could not make a new story.');
    } finally {
      setStoryLoading(false);
    }
  };

  const handleNarrationEdit = (value: string) => {
    setNarrationDraft(value);
    if (episode) {
      const updated: EpisodeData = {
        ...episode,
        fullNarration: value,
        wordCount: countWords(value),
      };
      setEpisode(updated);
      saveEpisode(updated);
    }
  };

  const handleClipPick = async (index: 0 | 1 | 2, file: File | undefined) => {
    if (!file) return;
    setClipErrors((prev) => {
      const next: [string, string, string] = [...prev] as [string, string, string];
      next[index] = '';
      return next;
    });

    try {
      const meta = await readClipMetadata(file);
      setClips((prev) => {
        const old = prev[index];
        if (old) URL.revokeObjectURL(old.url);
        const next: [UploadedClip | null, UploadedClip | null, UploadedClip | null] = [...prev] as [
          UploadedClip | null,
          UploadedClip | null,
          UploadedClip | null,
        ];
        next[index] = meta;
        return next;
      });
      if (mp4Result) {
        URL.revokeObjectURL(mp4Result.url);
        setMp4Result(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open this video clip.';
      setClipErrors((prev) => {
        const next: [string, string, string] = [...prev] as [string, string, string];
        next[index] = msg;
        return next;
      });
    }
  };

  const handleClipRemove = (index: 0 | 1 | 2) => {
    setClips((prev) => {
      const old = prev[index];
      if (old) URL.revokeObjectURL(old.url);
      const next: [UploadedClip | null, UploadedClip | null, UploadedClip | null] = [...prev] as [
        UploadedClip | null,
        UploadedClip | null,
        UploadedClip | null,
      ];
      next[index] = null;
      return next;
    });
  };

  const handleGenerateVoice = async () => {
    if (!apiKey) {
      setKeyEditorOpen(true);
      setTtsError('First paste your Gemini API key in the box at the top and tap Save.');
      return;
    }
    if (!narrationDraft.trim()) {
      setTtsError('Tap "New episode" in Step 1 first so there is a story to read.');
      return;
    }

    setTtsLoading(true);
    setTtsError('');
    try {
      const nextAudio = await generateNarrationAudio(apiKey, narrationDraft);
      if (narrationAudio) URL.revokeObjectURL(narrationAudio.url);
      setNarrationAudio(nextAudio);
      if (mp4Result) {
        URL.revokeObjectURL(mp4Result.url);
        setMp4Result(null);
      }
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Could not make the voice.');
    } finally {
      setTtsLoading(false);
    }
  };

  const handleBuildMp4 = async () => {
    if (!clips[0] || !clips[1] || !clips[2]) {
      setComposeError('Please upload all 3 video clips in Step 2 first.');
      return;
    }
    if (!narrationAudio) {
      setComposeError('Please make the voice narration in Step 3 first.');
      return;
    }

    setComposing(true);
    setComposeError('');
    setProgress({ stage: 'preparing', percent: 1, message: 'Starting video maker...' });

    if (mp4Result) {
      URL.revokeObjectURL(mp4Result.url);
      setMp4Result(null);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await composeShortMp4({
        clips: [clips[0], clips[1], clips[2]],
        narrationBlob: narrationAudio.blob,
        narrationText: narrationDraft,
        showCaptions,
        trimToNarration,
        onProgress: setProgress,
        signal: controller.signal,
      });
      setMp4Result(result);
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : 'Could not make the MP4 video.');
    } finally {
      abortRef.current = null;
      setComposing(false);
    }
  };

  const handleCancelBuild = () => {
    abortRef.current?.abort();
  };

  const allYoutubeText = episode
    ? `${episode.title}\n\n${episode.description}\n\n${episode.hashtags.join(' ')}`
    : '';

  return (
    <div className="min-h-screen bg-[#FFF9EE] pb-16">
      <main className="mx-auto flex w-full max-w-lg flex-col gap-4 px-3.5 pt-4">
        <MascotHeader />

        {/* API KEY CARD */}
        <section
          aria-label="Gemini API key"
          className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-[#EFE2CE]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  apiKey ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FFF0D6] text-[#C2540A]'
                }`}
              >
                <KeyRound className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-display text-base font-bold text-[#2B2118]">
                  Gemini API Key
                </h2>
                <p className="text-xs text-[#6B5A49]">
                  {apiKey ? 'Saved safely on this phone only' : 'Needed for story & voice (free)'}
                </p>
              </div>
            </div>

            {apiKey && !keyEditorOpen && (
              <button
                type="button"
                onClick={() => {
                  setKeyDraft(apiKey);
                  setKeyEditorOpen(true);
                }}
                className="min-h-[40px] rounded-xl bg-[#F8F3EA] px-3 py-1.5 text-xs font-bold text-[#5C4938] ring-1 ring-[#E9DCC8] active:scale-95"
              >
                Change
              </button>
            )}
          </div>

          {keyEditorOpen && (
            <form onSubmit={handleSaveKey} className="mt-3.5 flex flex-col gap-2.5">
              <p className="text-xs leading-relaxed text-[#5E4D3D]">
                Your key stays <strong>only inside this phone browser</strong>. It is never put in
                the code or sent to our server.
              </p>

              <div className="relative flex items-center">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder="Paste your Gemini API key here"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-[48px] w-full rounded-2xl border border-[#E6D5BC] bg-[#FFFDF9] py-2.5 pr-12 pl-3.5 text-sm text-[#2B2118] placeholder:text-[#A39280] focus:border-[#F97316] focus:ring-2 focus:ring-[#FDBA74]/50 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2 flex h-9 w-9 items-center justify-center rounded-xl text-[#786554] hover:bg-[#F5EBDC]"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={!keyDraft.trim()}
                  className="min-h-[46px] flex-1 rounded-2xl bg-[#2B2118] px-4 py-2.5 text-sm font-bold text-white transition active:scale-[0.98] disabled:opacity-40"
                >
                  Save on my phone
                </button>
                {apiKey && (
                  <button
                    type="button"
                    onClick={handleClearKey}
                    className="min-h-[46px] rounded-2xl bg-[#FEE2E2] px-3.5 py-2.5 text-sm font-bold text-[#B91C1C] active:scale-95"
                  >
                    Remove
                  </button>
                )}
              </div>

              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 self-start text-xs font-bold text-[#2563EB] underline underline-offset-2"
              >
                <span>Get a free Gemini API key in Google AI Studio</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </form>
          )}
        </section>

        {/* STEP 1: NEW EPISODE */}
        <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-[#EFE2CE]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F97316] text-sm font-bold text-white">
                1
              </span>
              <div>
                <h2 className="font-display text-lg font-bold text-[#2B2118]">
                  Make a new story
                </h2>
                <p className="text-xs text-[#6B5A49]">
                  Writes a 70–90 word story, 3 video prompts, title &amp; hashtags.
                </p>
              </div>
            </div>
            {episode && <CheckCircle2 className="h-6 w-6 shrink-0 text-[#16A34A]" />}
          </div>

          <div className="mt-3.5 flex flex-col gap-2.5">
            <input
              type="text"
              value={themeIdea}
              onChange={(e) => setThemeIdea(e.target.value)}
              placeholder="Optional idea (e.g. a rainy puddle) or leave blank"
              className="min-h-[46px] w-full rounded-2xl border border-[#E6D5BC] bg-[#FFFDF9] px-3.5 py-2.5 text-sm text-[#2B2118] placeholder:text-[#A39280] focus:border-[#F97316] focus:ring-2 focus:ring-[#FDBA74]/50 focus:outline-none"
            />

            <button
              type="button"
              onClick={handleNewEpisode}
              disabled={storyLoading}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#F97316] px-5 py-3 text-base font-extrabold text-white shadow-sm transition hover:bg-[#EA580C] active:scale-[0.98] disabled:opacity-60"
            >
              {storyLoading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>Writing story...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-5 w-5" />
                  <span>New episode</span>
                </>
              )}
            </button>
          </div>

          {storyError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-2xl bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C] ring-1 ring-[#FECACA]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{storyError}</span>
            </div>
          )}

          {episode && (
            <div className="mt-4 flex flex-col gap-4 border-t border-[#F2E6D5] pt-4">
              {/* Narration box */}
              <div className="rounded-2xl bg-[#FFFBF2] p-3.5 ring-1 ring-[#F2E0C4]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold text-[#2B2118]">
                    Story narration (3 scenes)
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                      narrationWordCount >= 70 && narrationWordCount <= 90
                        ? 'bg-[#DCFCE7] text-[#15803D]'
                        : 'bg-[#FEF3C7] text-[#92400E]'
                    }`}
                  >
                    {narrationWordCount} words (goal 70–90)
                  </span>
                </div>

                <textarea
                  value={narrationDraft}
                  onChange={(e) => handleNarrationEdit(e.target.value)}
                  rows={5}
                  aria-label="Story narration"
                  className="mt-2.5 w-full rounded-xl border border-[#EAD7B9] bg-white p-3 text-sm leading-relaxed text-[#2B2118] focus:border-[#F97316] focus:outline-none"
                />
                <p className="mt-1.5 text-[11px] text-[#7A6856]">
                  You can edit any word above before making the voice in Step 3.
                </p>
              </div>

              {/* 3 Video Prompts with Copy buttons */}
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold text-[#2B2118]">
                    3 Video Prompts (15s • 9:16 • silent)
                  </h3>
                </div>

                {episode.scenes.map((scene) => (
                  <div
                    key={scene.sceneNumber}
                    className="rounded-2xl bg-[#FAF7F2] p-3.5 ring-1 ring-[#ECE0CF]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-lg bg-[#DBEAFE] px-2.5 py-1 text-xs font-extrabold text-[#1D4ED8]">
                        Scene {scene.sceneNumber} • 15s
                      </span>
                      <CopyButton text={scene.videoPrompt} label={`Copy prompt ${scene.sceneNumber}`} />
                    </div>
                    <p className="mt-2 text-xs font-semibold text-[#6B5A49]">
                      Story line: &ldquo;{scene.narration}&rdquo;
                    </p>
                    <p className="mt-2 rounded-xl bg-white p-2.5 text-xs leading-relaxed text-[#2B2118] ring-1 ring-[#EFE4D4]">
                      {scene.videoPrompt}
                    </p>
                  </div>
                ))}
              </div>

              {/* YouTube Title, Description & Hashtags */}
              <div className="rounded-2xl bg-[#F5F9FF] p-3.5 ring-1 ring-[#D4E4FF]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#1E3A8A]">
                    YouTube Title, Description &amp; Hashtags
                  </h3>
                  <CopyButton text={allYoutubeText} label="Copy all" />
                </div>

                <div className="mt-3 flex flex-col gap-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2 rounded-xl bg-white p-2.5 ring-1 ring-[#E2ECFF]">
                    <div className="min-w-0">
                      <div className="font-extrabold text-[#1E40AF]">Title</div>
                      <div className="mt-0.5 text-sm font-bold text-[#1F2937]">{episode.title}</div>
                    </div>
                    <CopyButton text={episode.title} label="Copy" className="shrink-0" />
                  </div>

                  <div className="flex items-start justify-between gap-2 rounded-xl bg-white p-2.5 ring-1 ring-[#E2ECFF]">
                    <div className="min-w-0">
                      <div className="font-extrabold text-[#1E40AF]">Description</div>
                      <div className="mt-0.5 leading-relaxed text-[#374151]">
                        {episode.description}
                      </div>
                    </div>
                    <CopyButton text={episode.description} label="Copy" className="shrink-0" />
                  </div>

                  <div className="flex items-start justify-between gap-2 rounded-xl bg-white p-2.5 ring-1 ring-[#E2ECFF]">
                    <div className="min-w-0">
                      <div className="font-extrabold text-[#1E40AF]">Hashtags</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {episode.hashtags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-lg bg-[#EFF6FF] px-2 py-0.5 font-bold text-[#1D4ED8]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                    <CopyButton
                      text={episode.hashtags.join(' ')}
                      label="Copy"
                      className="shrink-0"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* STEP 2: UPLOAD 3 VIDEO CLIPS */}
        <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-[#EFE2CE]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2563EB] text-sm font-bold text-white">
                2
              </span>
              <div>
                <h2 className="font-display text-lg font-bold text-[#2B2118]">
                  Upload your 3 clips
                </h2>
                <p className="text-xs text-[#6B5A49]">
                  Pick Clip 1, Clip 2, and Clip 3 from your phone gallery.
                </p>
              </div>
            </div>
            {allClipsReady ? (
              <CheckCircle2 className="h-6 w-6 shrink-0 text-[#16A34A]" />
            ) : (
              <span className="rounded-full bg-[#EFF6FF] px-2.5 py-1 text-xs font-extrabold text-[#1D4ED8]">
                {uploadedClipCount}/3
              </span>
            )}
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-2.5">
            {([0, 1, 2] as const).map((idx) => {
              const clip = clips[idx];
              const err = clipErrors[idx];
              return (
                <div
                  key={idx}
                  className="rounded-2xl bg-[#FAF7F2] p-3 ring-1 ring-[#ECE0CF]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-[#2B2118]">
                      Clip {idx + 1} (Scene {idx + 1})
                    </span>
                    {clip && (
                      <button
                        type="button"
                        onClick={() => handleClipRemove(idx)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-xs font-bold text-[#B91C1C] ring-1 ring-[#FECACA] active:scale-95"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>

                  {clip ? (
                    <div className="mt-2.5 flex items-center gap-3">
                      <video
                        src={`${clip.url}#t=0.1`}
                        muted
                        playsInline
                        preload="metadata"
                        onClick={(e) => {
                          const v = e.currentTarget;
                          if (v.paused) {
                            v.play().catch(() => {});
                          } else {
                            v.pause();
                          }
                        }}
                        className="h-28 w-16 shrink-0 cursor-pointer rounded-xl bg-black object-cover ring-1 ring-[#DFD0B8]"
                      />
                      <div className="min-w-0 flex-1 text-xs text-[#5E4D3D]">
                        <p className="truncate font-bold text-[#2B2118]">{clip.file.name}</p>
                        <p className="mt-1">
                          Length: <strong>{formatSeconds(clip.duration)}</strong>
                        </p>
                        <p>
                          Size: {clip.width}×{clip.height}
                        </p>
                        <label
                          role="button"
                          className="mt-2 inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[#2563EB] ring-1 ring-[#BFDBFE] active:scale-95"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>Replace clip</span>
                          <input
                            type="file"
                            accept="video/*"
                            className="sr-only"
                            onChange={(e) => {
                              handleClipPick(idx, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <label
                      role="button"
                      className="mt-2.5 flex min-h-[56px] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#D8C5A8] bg-white px-4 py-3 text-sm font-bold text-[#5C4938] transition hover:border-[#2563EB] hover:text-[#2563EB] active:scale-[0.99]"
                    >
                      <Upload className="h-4 w-4 shrink-0" />
                      <span>Choose Clip {idx + 1} from phone</span>
                      <input
                        type="file"
                        accept="video/*"
                        data-testid={`clip-input-${idx + 1}`}
                        className="sr-only"
                        onChange={(e) => {
                          handleClipPick(idx, e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}

                  {err && (
                    <p className="mt-2 text-xs font-semibold text-[#B91C1C]">{err}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* STEP 3: MAKE NARRATION VOICE */}
        <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-[#EFE2CE]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-sm font-bold text-white">
                3
              </span>
              <div>
                <h2 className="font-display text-lg font-bold text-[#2B2118]">
                  Make the voice
                </h2>
                <p className="text-xs text-[#6B5A49]">
                  Always uses the same warm voice (<strong>{LOCKED_VOICE_NAME}</strong>).
                </p>
              </div>
            </div>
            {narrationAudio && <CheckCircle2 className="h-6 w-6 shrink-0 text-[#16A34A]" />}
          </div>

          <button
            type="button"
            onClick={handleGenerateVoice}
            disabled={ttsLoading || !narrationDraft.trim()}
            className="mt-3.5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#16A34A] px-5 py-3 text-base font-extrabold text-white shadow-sm transition hover:bg-[#15803D] active:scale-[0.98] disabled:opacity-45"
          >
            {ttsLoading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Making voice...</span>
              </>
            ) : (
              <>
                <Volume2 className="h-5 w-5" />
                <span>{narrationAudio ? 'Remake narration voice' : 'Make narration voice'}</span>
              </>
            )}
          </button>

          {ttsError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-2xl bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C] ring-1 ring-[#FECACA]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{ttsError}</span>
            </div>
          )}

          {narrationAudio && (
            <div className="mt-3.5 rounded-2xl bg-[#F0FDF4] p-3.5 ring-1 ring-[#BBF7D0]">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#166534]">
                <span>Voice ready ({narrationAudio.voice})</span>
                <span>{formatSeconds(narrationAudio.duration)}</span>
              </div>
              <audio
                src={narrationAudio.url}
                controls
                className="mt-2.5 h-10 w-full"
              />
            </div>
          )}
        </section>

        {/* STEP 4: JOIN CLIPS + VOICE + CAPTIONS -> 1080x1920 MP4 */}
        <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-[#EFE2CE]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#DC2626] text-sm font-bold text-white">
                4
              </span>
              <div>
                <h2 className="font-display text-lg font-bold text-[#2B2118]">
                  Make 1080×1920 MP4
                </h2>
                <p className="text-xs text-[#6B5A49]">
                  Joins your 3 clips, adds voice and big captions right on your phone.
                </p>
              </div>
            </div>
            {mp4Result && <CheckCircle2 className="h-6 w-6 shrink-0 text-[#16A34A]" />}
          </div>

          {!mp4Support.supported && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-2xl bg-[#FEF3C7] p-3 text-xs font-semibold text-[#92400E] ring-1 ring-[#FDE68A]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{mp4Support.reason}</span>
            </div>
          )}

          <div className="mt-3.5 flex flex-col gap-2 rounded-2xl bg-[#FAF7F2] p-3 ring-1 ring-[#ECE0CF]">
            <label className="flex min-h-[38px] cursor-pointer items-center justify-between gap-3 text-sm font-bold text-[#2B2118]">
              <span>Add large kids captions</span>
              <input
                type="checkbox"
                checked={showCaptions}
                onChange={(e) => setShowCaptions(e.target.checked)}
                className="h-5 w-5 accent-[#F97316]"
              />
            </label>
            <label className="flex min-h-[38px] cursor-pointer items-center justify-between gap-3 border-t border-[#ECE0CF] pt-2 text-sm font-bold text-[#2B2118]">
              <span>End video right after voice finishes</span>
              <input
                type="checkbox"
                checked={trimToNarration}
                onChange={(e) => setTrimToNarration(e.target.checked)}
                className="h-5 w-5 accent-[#F97316]"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            <span
              className={`rounded-full px-2.5 py-1 ${
                allClipsReady ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#F3ECE2] text-[#786554]'
              }`}
            >
              {uploadedClipCount}/3 clips uploaded
            </span>
            <span
              className={`rounded-full px-2.5 py-1 ${
                narrationAudio ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#F3ECE2] text-[#786554]'
              }`}
            >
              {narrationAudio ? 'Voice ready' : 'Voice needed'}
            </span>
          </div>

          {!composing ? (
            <button
              type="button"
              onClick={handleBuildMp4}
              disabled={!mp4Support.supported || !allClipsReady || !narrationAudio}
              className="mt-3.5 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-[#DC2626] px-5 py-3 text-base font-extrabold text-white shadow-sm transition hover:bg-[#B91C1C] active:scale-[0.98] disabled:opacity-40"
            >
              <Wand2 className="h-5 w-5" />
              <span>Make 1080×1920 MP4</span>
            </button>
          ) : (
            <div className="mt-3.5 rounded-2xl bg-[#FFF7ED] p-3.5 ring-1 ring-[#FED7AA]">
              <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-[#9A3412]">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{progress?.message ?? 'Making your video...'}</span>
                </span>
                <span>{progress?.percent ?? 0}%</span>
              </div>
              <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-[#FFEDD5]">
                <div
                  className="h-full rounded-full bg-[#F97316] transition-all duration-200"
                  style={{ width: `${progress?.percent ?? 2}%` }}
                />
              </div>
              <p className="mt-2 text-[11px] text-[#7C3A0C]">
                Keep your screen awake until this reaches 100%.
              </p>
              <button
                type="button"
                onClick={handleCancelBuild}
                className="mt-2.5 inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[#9A3412] ring-1 ring-[#FDBA74] active:scale-95"
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            </div>
          )}

          {composeError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-2xl bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C] ring-1 ring-[#FECACA]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{composeError}</span>
            </div>
          )}

          {mp4Result && (
            <div className="mt-4 rounded-2xl bg-[#F0FDF4] p-3.5 ring-1 ring-[#BBF7D0]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm font-extrabold text-[#166534]">
                  <Film className="h-4 w-4 shrink-0" />
                  <span>Your Short is ready!</span>
                </div>
                <span className="whitespace-nowrap rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-[#15803D] ring-1 ring-[#BBF7D0]">
                  {mp4Result.width}×{mp4Result.height} • {formatSizeMb(mp4Result.sizeBytes)}
                </span>
              </div>

              <div className="mt-3 flex justify-center">
                <video
                  src={mp4Result.url}
                  controls
                  playsInline
                  data-testid="final-mp4-video"
                  className="max-h-[420px] w-auto rounded-2xl bg-black shadow-md"
                />
              </div>

              <a
                href={mp4Result.url}
                download={`mimi-toto-${makeSlug(episode?.title ?? 'short')}-${OUTPUT_WIDTH}x${OUTPUT_HEIGHT}.mp4`}
                data-testid="download-mp4-link"
                className="mt-3.5 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-[#15803D] px-5 py-3 text-base font-extrabold text-white shadow-sm transition hover:bg-[#166534] active:scale-[0.98]"
              >
                <Download className="h-5 w-5" />
                <span>Download 1080×1920 MP4</span>
              </a>
            </div>
          )}
        </section>

        <footer className="pb-4 text-center text-xs text-[#8A7764]">
          100% free tier • Runs in your phone browser • API key never leaves your device
        </footer>
      </main>
    </div>
  );
}
