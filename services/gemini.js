const STYLE_PROMPTS = {
  explain_lines:
    'EXPLAIN LINE-BY-LINE MODE: Walk through what is written on the screen line by line from top to bottom. Do NOT just read difficult lines aloud or repeat heavy jargon—for each line or point, explain what it actually means in very simple, everyday words with a quick plain example when helpful. Speak directly like a helpful tutor teaching each line clearly, and never say meta phrases like "this screenshot shows".',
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
  'Write ONLY warm, natural spoken sentences suitable for listening aloud—like a helpful friend or tutor talking clearly.',
  'Vary your phrasing naturally; avoid repeating stiff transitions like "First," or "Next," on every sentence.',
  'Do NOT use markdown formatting, asterisks, hashtags, bullet symbols, or numbered lists like "1.".',
  'Keep sentences crisp and well-punctuated with commas and periods so speech flows smoothly.',
  'Cover EVERY single fact, concept, rule, definition, number, and detail—do NOT skip important content.'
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
  imageMimeType = 'image/png',
  style,
  language = 'en-IN',
  podcastMode = false,
  customCommand,
  ocrLines = [],
  isContinuation = false,
  previousContext = ''
}) {
  const { systemInstruction, userPrompt } = buildScreenPrompt({
    style,
    language,
    podcastMode,
    customCommand,
    ocrLines,
    isContinuation,
    previousContext
  });

  const raw = await callGemini({
    apiKey,
    model,
    systemInstruction,
    parts: [
      { text: userPrompt },
      { inlineData: { mimeType: imageMimeType, data: imageBase64 } }
    ],
    maxOutputTokens: 2400
  });

  const firstLine = ocrLines.length ? ocrLines[0].lineNumber : 1;
  const lastLine = ocrLines.length ? ocrLines[ocrLines.length - 1].lineNumber : 999;
  const blocks = parseAnchoredBlocks(raw, firstLine, lastLine);
  const fullText = blocks.map(b => b.text).join('\n').trim();

  return { fullText, blocks };
}

function buildScreenPrompt({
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
    ? `The screen just scrolled down to show more text. ${previousContext ? `Previous context: ${previousContext.slice(-350)}. ` : ''}Continue smoothly without repeating earlier content or saying hello. ${style === 'explain_lines' ? 'Explain each of the newly scrolled lines below one by one in simple, everyday language without skipping any line.' : 'Explain ONLY the newly scrolled lines listed below without skipping any point.'}`
    : (customCommand && customCommand.trim()
      ? `Follow the user's command: "${customCommand.trim()}". Read and explain ONLY the main document, article, or content shown here in simple words. Ignore any app menus, browser chrome, sidebars, icons, or window borders.`
      : (style === 'explain_lines'
        ? 'Go through the main content lines below from top to bottom and explain what each line means in very simple, everyday language so it is effortless to understand. Cover every line/point without skipping, and strictly ignore any browser tabs, menus, sidebars, or window borders.'
        : 'Read and explain ONLY the main document, article, PDF page, or core content visible here in simple, easy-to-understand words while covering every point completely. Strictly ignore any UI navigation, sidebars, menus, tabs, buttons, or window borders.'));

  return { systemInstruction, userPrompt: basePrompt + linesPreview };
}

async function streamGeminiSse({
  apiKey,
  model,
  systemInstruction,
  parts,
  maxOutputTokens = 2400,
  signal,
  onDelta
}) {
  if (!apiKey) {
    throw new Error('Gemini API key is missing. Add your API key in Settings.');
  }
  const safeModel = (model || 'gemini-3.5-flash-lite').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(safeModel)}:streamGenerateContent?alt=sse`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-goog-api-key': apiKey.trim()
      },
      body: JSON.stringify({
        systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0.4, maxOutputTokens }
      })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error?.message || `Gemini stream HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuf = '';
    let fullRaw = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const lines = sseBuf.split(/\r?\n/);
      sseBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonStr);
          const delta = (parsed?.candidates?.[0]?.content?.parts || [])
            .map(p => p.text || '')
            .join('');
          if (delta) {
            fullRaw += delta;
            if (onDelta) onDelta(delta, fullRaw);
          }
        } catch (_) {}
      }
    }

    return fullRaw;
  } finally {
    clearTimeout(timer);
  }
}

async function streamScreenImage({
  apiKey,
  model,
  imageBase64,
  imageMimeType = 'image/jpeg',
  style,
  language = 'en-IN',
  podcastMode = false,
  customCommand,
  ocrLines = [],
  isContinuation = false,
  previousContext = '',
  signal,
  onBlock
}) {
  const { systemInstruction, userPrompt } = buildScreenPrompt({
    style,
    language,
    podcastMode,
    customCommand,
    ocrLines,
    isContinuation,
    previousContext
  });

  const firstLine = ocrLines.length ? ocrLines[0].lineNumber : 1;
  const lastLine = ocrLines.length ? ocrLines[ocrLines.length - 1].lineNumber : 999;

  let fullRaw = '';
  let emittedIdx = 0;
  const tagRegex = /\[LINES:\s*(\d+)(?:\s*-\s*(\d+))?\s*\]/gi;
  const emittedBlocks = [];
  let firstBlockPartialOffset = 0;

  const flushReadyBlocks = (isFinal) => {
    const matches = [...fullRaw.matchAll(tagRegex)];
    if (!matches.length) {
      if (!isFinal) {
        const sentenceEnd = fullRaw.search(/[.?!।]\s/);
        if (emittedBlocks.length === 0 && sentenceEnd >= 45 && emittedIdx === 0) {
          const text = fullRaw.slice(0, sentenceEnd + 1).trim();
          emittedIdx = sentenceEnd + 1;
          const b = { startLine: firstLine, endLine: Math.min(lastLine, firstLine + 2), text };
          emittedBlocks.push(b);
          if (onBlock) onBlock(b);
        }
        return;
      }
      const rem = fullRaw.slice(emittedIdx).replace(tagRegex, '').trim();
      if (rem) {
        const b = { startLine: firstLine, endLine: lastLine, text: rem };
        emittedBlocks.push(b);
        if (onBlock) onBlock(b);
      }
      return;
    }

    // Fast-start: emit the very first sentence inside Block 0 immediately before waiting for [LINES] #2
    if (!isFinal && matches.length === 1 && emittedBlocks.length === 0 && firstBlockPartialOffset === 0) {
      const m0 = matches[0];
      const b0Start = m0.index + m0[0].length;
      const b0SoFar = fullRaw.slice(b0Start);
      const sEnd = b0SoFar.search(/[.?!।]\s/);
      if (sEnd >= 45) {
        const startLine = Number(m0[1]) || firstLine;
        const endLine = Math.max(startLine, Number(m0[2] || m0[1]) || startLine);
        const firstSentence = b0SoFar.slice(0, sEnd + 1).trim();
        firstBlockPartialOffset = b0Start + sEnd + 1;
        const b = { startLine, endLine, text: firstSentence };
        emittedBlocks.push(b);
        if (onBlock) onBlock(b);
        return;
      }
    }

    // Track emitted block index separately from match index when Block 0 had an early partial sentence
    const completedMatchCount = matches.length - (isFinal ? 0 : 1);
    const startMatchIdx = firstBlockPartialOffset > 0 ? emittedBlocks.length - 1 : emittedBlocks.length;

    for (let mIdx = startMatchIdx; mIdx < completedMatchCount; mIdx++) {
      const m = matches[mIdx];
      const startLine = Number(m[1]) || firstLine;
      const endLine = Math.max(startLine, Number(m[2] || m[1]) || startLine);
      const textStart = (mIdx === 0 && firstBlockPartialOffset > 0) ? firstBlockPartialOffset : (m.index + m[0].length);
      const textEnd = mIdx + 1 < matches.length ? matches[mIdx + 1].index : fullRaw.length;
      const text = fullRaw.slice(textStart, textEnd).trim();
      if (text) {
        const b = { startLine, endLine, text };
        emittedBlocks.push(b);
        if (onBlock) onBlock(b);
      } else {
        emittedBlocks.push({ startLine, endLine, text: '' });
      }
      emittedIdx = textEnd;
    }
  };

  fullRaw = await streamGeminiSse({
    apiKey,
    model,
    systemInstruction,
    parts: [
      { text: userPrompt },
      { inlineData: { mimeType: imageMimeType, data: imageBase64 } }
    ],
    maxOutputTokens: 2400,
    signal,
    onDelta: (_delta, currentFull) => {
      fullRaw = currentFull;
      flushReadyBlocks(false);
    }
  });

  flushReadyBlocks(true);
  const validBlocks = emittedBlocks.filter(b => b.text && b.text.length > 0);
  const fullText = validBlocks.map(b => b.text).join('\n').trim();
  return { fullText, blocks: validBlocks };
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

const CIRCLE_ACTION_PROMPTS = {
  answer:
    'CIRCLE TO ANSWER (DIRECT & BRIEF): Give ONLY the direct, exact answer in 1 to 3 short, clear sentences (ideally under 45 words). If it is a question, MCQ, error, word, button, or concept, state the direct answer right away with zero intro, zero filler, and do NOT over-explain.',
  explain:
    'Explain simply in 2 to 4 plain, everyday sentences what is inside the selection and what it means. Never say "this image shows".',
  identify:
    'Identify in 1 to 3 crisp sentences what the selected object, logo, person, error, or symbol is and what it does.',
  solve:
    'SOLVE MODE (MATH & CODE ONLY): Output ONLY the final solved math answer or clean working code—no greetings, no filler, no long explanations. If it is a MATH, physics, or MCQ problem: write at most 2 ultra-short equation lines only if multi-step and ALWAYS finish with a final line formatted strictly as "Answer: <exact final answer only>". If it is CODE, a programming question, or an error to fix: output ONLY the complete, ready-to-paste working code inside a single fenced code block (```language\n...\n```) with ZERO text before or after the code block.',
  translate:
    'Give the direct Hindi translation/meaning in 1 to 3 short, natural everyday Hindi sentences with zero filler.'
};

function extractCopyableSolveText(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return { copyText: '', isCode: false, mathAnswer: '' };

  const codeMatches = [...raw.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)];
  if (codeMatches.length > 0) {
    const code = codeMatches.map(m => m[1].replace(/\s+$/, '')).join('\n\n').trim();
    return { copyText: code, isCode: true, mathAnswer: '' };
  }

  const ansMatch = raw.match(/(?:^|\n)\s*(?:final\s*)?answer\s*:\s*(.+)$/im);
  if (ansMatch && ansMatch[1]) {
    const ans = ansMatch[1].trim().replace(/^\$+([^$]+)\$+$/, '$1').trim();
    return { copyText: ans, isCode: false, mathAnswer: ans };
  }

  return { copyText: raw, isCode: false, mathAnswer: raw };
}

async function streamCircleSelection({
  apiKey,
  model,
  imageBase64,
  imageMimeType = 'image/jpeg',
  ocrText = '',
  action = 'answer',
  customQuestion = '',
  previousContext = '',
  style = 'explain_lines',
  language = 'en-IN',
  signal,
  onDelta,
  onSentence
}) {
  const trimmedQ = customQuestion ? customQuestion.trim() : '';
  const isSolveDirect = action === 'solve' && !trimmedQ;
  const isAnswerDirect = (action === 'answer' || action === 'identify' || action === 'translate') && !trimmedQ;
  const effectiveLang = action === 'translate' ? 'hi-IN' : language;
  const actionRule = trimmedQ
    ? `Answer the user's specific question concisely and directly about the selected screen region: "${trimmedQ}".`
    : (CIRCLE_ACTION_PROMPTS[action] || CIRCLE_ACTION_PROMPTS.answer);

  let systemInstruction;
  if (isSolveDirect) {
    systemInstruction = [
      'You are Sunoo Solver, a fast, exact math and code solver.',
      actionRule,
      'Strict rule: provide ONLY the math answer / code solution so the user can copy just the answer cleanly.'
    ].join(' ');
  } else if (isAnswerDirect) {
    systemInstruction = [
      'You are Sunoo Circle-to-Answer on Windows.',
      actionRule,
      LANGUAGE_PROMPTS[effectiveLang] || '',
      'Use clean spoken sentences without markdown bullets, asterisks, or meta phrases like "this image shows". Keep it fast and straight to the answer.'
    ].filter(Boolean).join(' ');
  } else {
    systemInstruction = [
      'You are Sunoo Circle-to-Search, a fast visual AI assistant on Windows.',
      actionRule,
      getStylePrompt(style === 'verbatim' ? 'simple' : style, effectiveLang),
      SPOKEN_RULES
    ].filter(Boolean).join(' ');
  }

  const promptParts = [
    previousContext ? `Earlier answer about this selection:\n${previousContext.slice(0, 1200)}\n` : '',
    trimmedQ
      ? `User question: ${trimmedQ}`
      : (isSolveDirect
        ? 'Solve the math problem or write/fix the code shown in this selected area. Give ONLY the clean answer/code.'
        : (action === 'explain'
          ? 'Explain what is in this selected area simply.'
          : 'Give the direct answer or meaning for what is shown in this selected area.')),
    ocrText ? `\nReadable text inside selection:\n${ocrText.slice(0, 2000)}` : ''
  ].filter(Boolean).join('\n');

  let cursor = 0;
  const minSentenceChars = isAnswerDirect ? 14 : 22;
  const fullText = await streamGeminiSse({
    apiKey,
    model,
    systemInstruction,
    parts: [
      { text: promptParts },
      { inlineData: { mimeType: imageMimeType, data: imageBase64 } }
    ],
    maxOutputTokens: isAnswerDirect ? 450 : 1200,
    signal,
    onDelta: (delta, fullSoFar) => {
      if (onDelta) onDelta(delta, fullSoFar);
      if (onSentence && !isSolveDirect) {
        while (true) {
          const slice = fullSoFar.slice(cursor);
          const idx = slice.search(/[.?!।](?:\s|$)/);
          if (idx === -1 || idx < minSentenceChars) break;
          const endPos = cursor + idx + 1;
          const sentence = fullSoFar.slice(cursor, endPos).trim();
          cursor = endPos;
          if (sentence) onSentence(sentence);
        }
      }
    }
  });

  const cleanText = fullText.trim();
  if (onSentence && !isSolveDirect) {
    const rem = cleanText.slice(cursor).trim();
    if (rem) onSentence(rem);
  }

  const solved = isSolveDirect
    ? extractCopyableSolveText(cleanText)
    : { copyText: cleanText, isCode: false, mathAnswer: '' };

  return {
    text: cleanText,
    copyText: solved.copyText || cleanText,
    isCode: solved.isCode,
    mathAnswer: solved.mathAnswer
  };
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
  streamScreenImage,
  streamCircleSelection,
  explainPdfChunk,
  askFollowUp,
  testApiKey
};
