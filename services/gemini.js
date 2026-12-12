const STYLE_PROMPTS = {
  simple:
    'Use simple, clear, everyday English that is easy to understand when listening aloud. Avoid heavy jargon—if a technical term appears, explain what it means right away in plain words.',
  super_simple:
    'Explain everything in super simple words, as if explaining to a beginner or teenager. Break complex ideas into short, friendly sentences with relatable everyday examples.',
  hinglish:
    'Explain in friendly, simple Indian English with light conversational Hinglish touches where natural (for example "basically", "matlab", "yaani") so it feels like a helpful Indian friend explaining it to you.'
};

const SPOKEN_RULES = [
  'Write ONLY plain spoken sentences suitable for text-to-speech.',
  'Do NOT use markdown formatting, asterisks, hashtags, bullet symbols, or numbered lists like "1.".',
  'Use smooth spoken transitions like "First,", "Next,", "Another important point is," and "Finally,".',
  'Cover EVERY single fact, concept, rule, definition, number, and detail—do NOT skip or overly summarize away content.'
].join(' ');

function getStylePrompt(style) {
  return STYLE_PROMPTS[style] || STYLE_PROMPTS.simple;
}

async function callGemini({ apiKey, model, parts, systemInstruction, maxOutputTokens = 2048 }) {
  if (!apiKey) {
    throw new Error('Gemini API key is missing. Open Settings and paste your API key.');
  }
  const safeModel = (model || 'gemini-3.5-flash-lite').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(safeModel)}:generateContent`;

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.35,
      maxOutputTokens
    }
  };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-goog-api-key': apiKey.trim()
        },
        body: JSON.stringify(body)
      });
    } finally {
      clearTimeout(timer);
    }

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const candidate = data?.candidates?.[0];
      const text = (candidate?.content?.parts || [])
        .map(p => p.text || '')
        .join('')
        .trim();
      if (!text) {
        const blockReason = data?.promptFeedback?.blockReason || candidate?.finishReason;
        throw new Error(`Gemini returned no text${blockReason ? ` (${blockReason})` : ''}.`);
      }
      return text;
    }

    const msg = data?.error?.message || `Gemini API HTTP ${res.status}`;
    if (res.status === 429 && attempt < 2) {
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
      lastErr = new Error(msg);
      continue;
    }
    throw new Error(msg);
  }
  throw lastErr || new Error('Gemini API call failed.');
}

async function explainScreenImage({ apiKey, model, imageBase64, style, customCommand }) {
  const systemInstruction = [
    'You are an AI reading assistant helping a user understand whatever is currently displayed on their computer screen.',
    getStylePrompt(style),
    SPOKEN_RULES
  ].join(' ');

  const userPrompt = customCommand && customCommand.trim()
    ? `Follow the user's command: "${customCommand.trim()}". Read and explain the main content visible on the screen thoroughly in simple words without missing important details. Ignore tiny OS taskbar/window chrome unless relevant.`
    : 'Look at what is visible on this screen (such as a PDF page, article, slides, code, or notes). Read through and explain everything in the main content area in simple, easy-to-understand words while covering every point completely.';

  return callGemini({
    apiKey,
    model,
    systemInstruction,
    parts: [
      { text: userPrompt },
      { inlineData: { mimeType: 'image/png', data: imageBase64 } }
    ],
    maxOutputTokens: 2048
  });
}

async function explainPdfChunk({
  apiKey,
  model,
  pages,
  totalPages,
  previousSummary,
  style,
  customCommand
}) {
  const startPage = pages[0].pageNumber;
  const endPage = pages[pages.length - 1].pageNumber;

  const systemInstruction = [
    'You are an AI tutor reading a multi-page PDF aloud in simple words so the user understands everything effortlessly without getting bored.',
    getStylePrompt(style),
    SPOKEN_RULES
  ].join(' ');

  const pagesBlock = pages
    .map(p => `--- PAGE ${p.pageNumber} of ${totalPages} ---\n${p.text || '[Very little selectable text on this page]'}`)
    .join('\n\n');

  const prompt = [
    previousSummary ? `Brief context from earlier pages: ${previousSummary}\n` : '',
    `Now explain Pages ${startPage} to ${endPage} (out of ${totalPages}) completely in simple spoken words.`,
    customCommand && customCommand.trim() ? `User command: ${customCommand.trim()}` : '',
    'Make sure you cover EVERY concept, fact, list item, and example from these pages so nothing is missed.',
    startPage === 1 ? 'Start with a quick one-sentence welcome to the document, then dive straight into Page 1.' : 'Continue naturally from the previous section without repeating greetings.',
    'At the very end, on a new line write exactly: ===CONTEXT=== followed by a 2-sentence summary of these pages for continuity (that part will not be spoken).',
    '\nPDF TEXT:\n',
    pagesBlock
  ].filter(Boolean).join('\n');

  const raw = await callGemini({
    apiKey,
    model,
    systemInstruction,
    parts: [{ text: prompt }],
    maxOutputTokens: 3072
  });

  const marker = '===CONTEXT===';
  const idx = raw.indexOf(marker);
  if (idx !== -1) {
    return {
      spokenText: raw.slice(0, idx).trim(),
      rollingSummary: raw.slice(idx + marker.length).trim()
    };
  }
  return {
    spokenText: raw.trim(),
    rollingSummary: raw.slice(0, 300).trim()
  };
}

async function askFollowUp({ apiKey, model, contextText, question, style }) {
  const systemInstruction = [
    'You are an AI reading assistant answering a follow-up question about what the user was just listening to.',
    getStylePrompt(style),
    SPOKEN_RULES
  ].join(' ');

  const prompt = [
    'Content the user is currently reading/listening to:',
    contextText ? contextText.slice(0, 6000) : '(No active page context)',
    '',
    `User's question: ${question}`,
    'Answer clearly and directly in simple spoken words.'
  ].join('\n');

  return callGemini({
    apiKey,
    model,
    systemInstruction,
    parts: [{ text: prompt }],
    maxOutputTokens: 1200
  });
}

async function testApiKey(apiKey, model) {
  const reply = await callGemini({
    apiKey,
    model,
    parts: [{ text: 'Reply with exactly: OK' }],
    maxOutputTokens: 32
  });
  return reply;
}

module.exports = {
  explainScreenImage,
  explainPdfChunk,
  askFollowUp,
  testApiKey
};
