# Sunoo — AI Screen & PDF Explainer

A lightweight Windows background assistant that reads whatever is on your screen (**press Shift twice**) or explains full **40+ page PDFs** in simple words without skipping details, spoken aloud in an **Indian English** voice.

## Features
- **Works Silently in the Background (`Shift × 2`)**: Press **Shift twice** anywhere on Windows to capture your screen and hear a simple Indian English explanation—no browser window needed. Press **Shift twice** again to stop speaking.
- **Auto-Starts with Windows**: Run `install-autostart.ps1` (already installed if set up) so Sunoo starts silently on login via `sunoo-silent.vbs`.
- **Full PDF Explainer**: Open `http://127.0.0.1:4789` (via `start-app.bat`), drop a 40-page PDF, and listen immediately while upcoming pages prefetch in the background.
- **Indian English Neural Voices**: Powered by Microsoft Edge TTS (`en-IN-NeerjaNeural` & `en-IN-PrabhatNeural`).
- **Gemini Cloud API**: Fast multimodal screen understanding (`gemini-flash-latest`) and complete explanations.

## Setup & Run (Windows)
1. Install dependencies:
   ```cmd
   npm install
   ```
2. Optional — enable silent auto-start on Windows login:
   ```powershell
   powershell -ExecutionPolicy Bypass -File install-autostart.ps1
   ```
3. To start silently right now without opening a browser: double-click `sunoo-silent.vbs`.
   To open the PDF & Settings UI: double-click `start-app.bat` (opens `http://127.0.0.1:4789`).
4. In **Settings** (`⚙️`), paste your Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey), click **Test**, and **Save Settings**.
