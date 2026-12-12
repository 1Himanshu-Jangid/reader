# Sunoo — AI Screen & PDF Explainer

A lightweight Windows app that reads whatever is on your screen (via **double-pressing Right Shift**) or explains full **40+ page PDFs** in simple words without skipping details, spoken aloud in an **Indian English** voice.

## Features
- **Double Right-Shift (`R-Shift × 2`)**: Captures your current screen and explains everything visible in ~3–5 seconds.
- **Full PDF Explainer**: Extracts all pages and starts speaking Pages 1–2 immediately while prefetching upcoming pages in the background.
- **Indian English Neural Voices**: Powered by Microsoft Edge TTS (`en-IN-NeerjaNeural` & `en-IN-PrabhatNeural`).
- **Gemini Cloud API**: Fast multimodal screen understanding and complete, easy-to-understand PDF explanations.
- **Follow-up Q&A**: Ask any question about what you just heard and get a spoken answer.

## Setup & Run (Windows)
1. Install dependencies:
   ```cmd
   npm install
   ```
2. Double-click `start-app.bat` (or run `npm start` and open `http://127.0.0.1:4789`).
3. Open **Settings** (`⚙️`), paste your Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey), click **Test**, and **Save Settings**.
