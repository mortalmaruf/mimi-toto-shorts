import type { EpisodeData } from './types';

const API_KEY_STORAGE = 'mimi_toto_gemini_api_key';
const EPISODE_STORAGE = 'mimi_toto_current_episode';
const RECENT_TITLES_STORAGE = 'mimi_toto_recent_titles';

export function getSavedApiKey(): string {
  try {
    return window.localStorage.getItem(API_KEY_STORAGE)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveApiKey(key: string): void {
  try {
    const clean = key.trim();
    if (clean) {
      window.localStorage.setItem(API_KEY_STORAGE, clean);
    } else {
      window.localStorage.removeItem(API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota errors in private browsing modes.
  }
}

export function clearApiKey(): void {
  try {
    window.localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    // Ignore
  }
}

export function getSavedEpisode(): EpisodeData | null {
  try {
    const raw = window.localStorage.getItem(EPISODE_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EpisodeData;
    if (!parsed || !Array.isArray(parsed.scenes) || parsed.scenes.length !== 3) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveEpisode(episode: EpisodeData): void {
  try {
    window.localStorage.setItem(EPISODE_STORAGE, JSON.stringify(episode));
  } catch {
    // Ignore
  }
}

export function getRecentTitles(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_TITLES_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberEpisodeTitle(title: string): void {
  try {
    const clean = title.trim();
    if (!clean) return;
    const prev = getRecentTitles().filter((item) => item.toLowerCase() !== clean.toLowerCase());
    const next = [clean, ...prev].slice(0, 15);
    window.localStorage.setItem(RECENT_TITLES_STORAGE, JSON.stringify(next));
  } catch {
    // Ignore
  }
}
