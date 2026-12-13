const STYLE_PROMPTS = {
  simple:
    'Explain what is written on screen in very simple, clear, everyday words so anyone can understand immediately. Do not just read difficult sentences verbatim—translate complex ideas and technical terms into plain, easy spoken English with quick examples.',
  super_simple:
    'Act like a friendly, patient teacher explaining what is written here to a complete beginner. Break every concept down into super simple everyday words and relatable real-life examples while still covering every single detail.',
  hinglish:
    'Explain in friendly, simple Indian English with light conversational Hinglish touches where natural (for example "basically", "matlab", "yaani") so it feels like a helpful Indian friend explaining it to you.',
  verbatim:
    'Read the text clearly and accurately in smooth spoken sentences without skipping anything.'
};

const LANGUAGE_PROMPTS = {
  'en-IN': '',
  'hi-IN':
    'IMPORTANT LANGUAGE RULE: Write the entire explanation in natural, simple everyday Hindi using Devanagari script (for example "यह बताता है कि..."), keeping essential technical terms clear. Do NOT reply in English paragraphs—speak in clear Hindi.',
  hinglish:
    'IMPORTANT LANGUAGE RULE: Write in friendly Indian English mixed naturally with conversational Hinglish phrases (like "basically", "matlab", "yaani", "chaliye samajhte hain") so it sounds warm and effortless.'
};

const SPOKEN_RULES = [
  'Write ONLY plain spoken sentences suitable for text-to-speech.',
  'Do NOT use markdown formatting, asterisks, hashtags, bullet symbols, or numbered lists like "1.".',
  'Use smooth spoken transitions like "First,", "Next,", "Another important point is," and "Finally,".',
  'Cover EVERY single fact, concept, rule, definition, number, and detail—do NOT skip or overly summarize away content.'
].join(' ');

function getStylePrompt(style, language = 'en-IN') {
  const base = STYLE_PROMPTS[style] || STYLE_PROMPTS.simple;
  const lang = LANGUAGE_PROMPTS[language] || '';
  return [base, lang].filter(Boolean).join(' ');
}

function getPodcastInstruction() {
  return [
    'PODCAST MODE: Format your response as an engaging, friendly two-host conversation between NEERJA and PRABHAT.',
    'Start EVERY speaker turn on a new line with strictly "NEERJA:" or "PRABHAT:" (do not use bold or markdown).',
    'Keep each turn 1 to 3 short, natural spoken sentences, bouncing back and forth smoothly while covering EVERY fact and detail without skipping.'
  ].join(' ');
}

async function callGemini({ apiKey, model, parts, systemInstruction, maxOutputTokens = 2048 }) {
  if (!apiKey) {
    throw new Error('Gemini API key is missing. Add your API key in Settings.');
  }
  const safeModel = (model || 'gemini-3.5-flash-lite').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(safeModel)}:generateContent`;

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.4,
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

function parseAnchoredBlocks(rawText, fallbackStart = 1, fallbackEnd = 999) {
  const regex = /\[LINES:\s*(\d+)(?:\s*-\s*(\d+))?\s*\]/gi;
  const matches = [...rawText.matchAll(regex)];
  if (!matches.length) {
    const clean = rawText.replace(regex, '').trim();
    return [{ startLine: fallbackStart, endLine: fallbackEnd, text: clean }];
  }

  const blocks = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const startLine = Number(m[1]) || fallbackStart;
    const endLine = Number(m[2] || m[1]) || startLine;
    const textStart = m.index + m[0].length;
    const textEnd = i + 1 < matches.length ? matches[i + 1].index : rawText.length;
    const text = rawText.slice(textStart, textEnd).trim();
    if (text) {
      blocks.push({ startLine, endLine: Math.max(startLine, endLine), text });
    }
  }
  return blocks.length ? blocks : [{ startLine: fallbackStart, endLine: fallbackEnd, text: rawText.replace(regex, '').trim() }];
}

async function explainScreenImage({
  apiKey,
  model,
  imageBase64,
  style,
  language = 'en-IN',
  podcastMode = false,
  customCommand,
  ocrLines = [],
  isContinuation = false,
  previousContext = ''
}) {
  const hasLines = Array.isArray(ocrLines) && ocrLines.length > 0;

  const systemInstruction = [
    'You are an AI reading assistant helping a user understand whatever is currently displayed on their computer screen.',
    getStylePrompt(style, language),
    SPOKEN_RULES,
    podcastMode ? getPodcastInstruction() : '',
    hasLines
      ? 'Important: You are also given numbered lines [L1], [L2], ... from the screen. Organize your explanation strictly top-to-bottom in small, tight 1 to 2 sentence blocks, each covering ONLY 1 to 3 consecutive lines on screen. Start EACH block on a new line with [LINES: start-end] (for example [LINES: 14-15]). Never read or mention the [LINES: ...] tag itself.'
      : ''
  ].filter(Boolean).join(' ');

  const linesPreview = hasLines
    ? '\n\nDetected screen lines for reference:\n' + ocrLines.slice(0, 120).map(l => `[L${l.lineNumber}] ${l.text}`).join('\n')
    : '';

  const basePrompt = isContinuation
    ? `The screen just scrolled down to show more text. ${previousContext ? `Previous context: ${previousContext.slice(-350)}. ` : ''}Continue smoothly without repeating earlier content or saying hello. Explain ONLY the newly scrolled lines listed below without skipping any point.`
    : (customCommand && customCommand.trim()
      ? `Follow the user's command: "${customCommand.trim()}". Read and explain ONLY the main document, article, or content shown here in simple words. Ignore any app menus, browser chrome, sidebars, icons, or window borders.`
      : 'Read and explain ONLY the main document, article, PDF page, or core content visible here in simple, easy-to-understand words while covering every point completely. Strictly ignore any UI navigation, sidebars, menus, tabs, buttons, or window borders.');

  const raw = await callGemini({
    apiKey,
    model,
    systemInstruction,
    parts: [
      { text: basePrompt + linesPreview },
      { inlineData: { mimeType: 'image/png', data: imageBase64 } }
    ],
    maxOutputTokens: 2400
  });

  const firstLine = hasLines ? ocrLines[0].lineNumber : 1;
  const lastLine = hasLines ? ocrLines[ocrLines.length - 1].lineNumber : 999;
  const blocks = parseAnchoredBlocks(raw, firstLine, lastLine);
  const fullText = blocks.map(b => b.text).join('\n').trim();

  return { fullText, blocks };
}

async function explainPdfChunk({
  apiKey,
  model,
  pages,
  totalPages,
  previousSummary,
  style,
  language = 'en-IN',
  podcastMode = false,
  customCommand
}) {
  const startPage = pages[0].pageNumber;
  const endPage = pages[pages.length - 1].pageNumber;

  const systemInstruction = [
    'You are an AI tutor reading a multi-page PDF aloud in simple words so the user understands everything effortlessly without getting bored.',
    getStylePrompt(style, language),
    SPOKEN_RULES,
    podcastMode ? getPodcastInstruction() : ''
  ].filter(Boolean).join(' ');

  const pagesBlock = pages
    .map(p => `--- PAGE ${p.pageNumber} of ${totalPages} ---\n${p.text || '[Very little selectable text on this page]'}`)
    .join('\n\n');

  const prompt = [
    previousSummary ? `Brief context from earlier pages: ${previousSummary}\n` : '',
    `Now explain Pages ${startPage} to ${endPage} (out of ${totalPages}) completely.`,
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
    maxOutputTokens: 3200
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

async function askFollowUp({ apiKey, model, contextText, question, style, language = 'en-IN' }) {
  const systemInstruction = [
    'You are an AI reading assistant answering a follow-up question about what the user was just listening to.',
    getStylePrompt(style, language),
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
