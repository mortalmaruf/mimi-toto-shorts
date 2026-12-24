# Mimi & Toto — Kids Shorts Maker

A simple, free-tier web app made for Android phone browsers to create 9:16 kids' YouTube Shorts featuring:

- **Mimi**: a curious orange bunny with a blue scarf
- **Toto**: a kind baby turtle with a red cap

## How it works

1. **Save your Gemini API key** inside the app. It stays only on your phone (`localStorage`) and is never stored in code or on a server.
2. **Tap "New episode"** to generate a fresh 70–90 word 3-scene story, 3 silent 15-second 9:16 video prompts (each with a **Copy** button), plus a YouTube title, description, and hashtags.
3. **Upload your 3 video clips** from your phone gallery.
4. **Tap "Make narration voice"** to generate Gemini Text-to-Speech using the same warm voice (`Sulafat`) every time.
5. **Tap "Make 1080×1920 MP4"** to join your 3 clips, add the voice and large captions directly in your phone browser, and download the finished MP4.

## Stack

- React + Vite + TypeScript + Tailwind CSS
- Gemini Interactions API (`gemini-helium` for stories, `gemini-3.8-flash-tts` for locked-voice narration)
- Browser WebCodecs (`VideoEncoder` + `AudioEncoder`) + `mp4-muxer` for 100% free on-device 1080×1920 MP4 export
