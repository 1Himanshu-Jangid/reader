# Sunoo — Quick Screen Search (Circle-to-Answer)

A fast Windows desktop app that lets you press **Left Shift × 2** anywhere, select any box or circle on your screen, and get an instant direct answer, explanation, translation, or copyable math/code solution with natural Indian English and Hindi voices.

## Features
- **Left Shift × 2 Anywhere**: Opens a smooth screen overlay with **Box** (default) or **Circle** selection.
- **Circle-to-Answer Modes**:
  - **Answer**: Short, direct answer immediately.
  - **Explain**: Plain-language explanation.
  - **Solve**: Concise math solution or clean code with 1-click **Copy Answer / Copy Code**.
  - **Hindi**: Direct Hindi meaning/translation.
- **Indian Neural Voices**: Microsoft Edge TTS (`en-IN-NeerjaNeural`, `en-IN-PrabhatNeural`, `hi-IN-SwaraNeural`, `hi-IN-MadhurNeural`) with adjustable speed and floating mini-pill.

## Setup & Run (Windows)
1. Install dependencies:
   ```cmd
   npm install
   ```
2. Launch Sunoo via `start-app.bat` (or Desktop shortcut installed by `install-autostart.ps1`).
3. In **Settings**, add your Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey), click **Test**, and **Save API Settings**.
