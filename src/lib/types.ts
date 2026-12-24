export interface EpisodeScene {
  sceneNumber: 1 | 2 | 3;
  narration: string;
  videoPrompt: string;
}

export interface EpisodeData {
  id: string;
  createdAt: string;
  title: string;
  description: string;
  hashtags: string[];
  scenes: [EpisodeScene, EpisodeScene, EpisodeScene];
  fullNarration: string;
  wordCount: number;
  modelUsed: string;
}

export interface UploadedClip {
  file: File;
  url: string;
  duration: number;
  width: number;
  height: number;
}

export interface NarrationAudio {
  blob: Blob;
  url: string;
  duration: number;
  mimeType: string;
  voice: string;
  modelUsed: string;
}

export interface CaptionCue {
  text: string;
  words: string[];
  startTime: number;
  endTime: number;
}
