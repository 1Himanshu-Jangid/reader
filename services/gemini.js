const LANGUAGE_PROMPTS = {
  'en-IN': '',
  'hi-IN':
    'IMPORTANT LANGUAGE RULE: Reply in natural, simple everyday Hindi using Devanagari script (keeping essential technical terms clear).',
  hinglish:
    'IMPORTANT LANGUAGE RULE: Reply in friendly Indian English mixed naturally with simple conversational Hinglish phrases when helpful.'
};

const CIRCLE_ACTION_PROMPTS = {
  answer:
    'CIRCLE TO ANSWER (DIRECT & BRIEF): Give ONLY the direct, exact answer in 1 to 3 short, clear sentences (ideally under 45 words). If it is a question, MCQ, error, word, button, or concept, state the direct answer right away with zero intro, zero filler, and do NOT over-explain.',
  explain:
    'Explain simply in 2 to 4 plain, everyday sentences what is inside the selection and what it means. Never say "this image shows".',
  solve:
    'SOLVE MODE (MATH & CODE ONLY): Output ONLY the final solved math answer or clean working code—no greetings, no filler, no long explanations. If it is a MATH, physics, or MCQ problem: write at most 2 ultra-short equation lines only if multi-step and ALWAYS finish with a final line formatted strictly as "Answer: <exact final answer only>". If it is CODE, a programming question, or an error to fix: output ONLY the complete, ready-to-paste working code inside a single fenced code block (```language\n...\n```) with ZERO text before or after the code block.',
  translate:
    'Give the direct Hindi translation/meaning in 1 to 3 short, natural everyday Hindi sentences with zero filler.'
};

async function callGemini({ apiKey, model, parts, systemInstruction, maxOutputTokens = 1024 }) {
  if (!apiKey) {
    throw new Error('Gemini API key is missing. Add your API key in Settings.');
  }
  const safeModel = (model || 'gemini-3.5-flash-lite').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(safeModel)}:generateContent`;

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.4, maxOutputTokens }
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
      const text = (candidate?.content?.parts || []).map(p => p.text || '').join('').trim();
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

async function streamGeminiSse({
  apiKey,
  model,
  systemInstruction,
  parts,
  maxOutputTokens = 1200,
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
        generationConfig: { temperature: 0.35, maxOutputTokens }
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
  action = 'answer',
  customQuestion = '',
  previousContext = '',
  language = 'en-IN',
  signal,
  onDelta,
  onSentence
}) {
  const trimmedQ = customQuestion ? customQuestion.trim() : '';
  const isSolveDirect = action === 'solve' && !trimmedQ;
  const isAnswerDirect = (action === 'answer' || action === 'translate') && !trimmedQ;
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
  } else {
    systemInstruction = [
      'You are Sunoo Circle-to-Answer on Windows.',
      actionRule,
      LANGUAGE_PROMPTS[effectiveLang] || '',
      'Use clean spoken sentences without markdown bullets, asterisks, or meta phrases like "this image shows".'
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
          : 'Give the direct answer or meaning for what is shown in this selected area.'))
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

async function askFollowUp({ apiKey, model, contextText, question, language = 'en-IN' }) {
  const systemInstruction = [
    'You are Sunoo, answering a follow-up question concisely in simple spoken words.',
    LANGUAGE_PROMPTS[language] || '',
    'Keep it brief, direct, and easy to understand without markdown formatting.'
  ].filter(Boolean).join(' ');

  const prompt = [
    'Previous answer context:',
    contextText ? contextText.slice(0, 4000) : '(No previous context)',
    '',
    `User's question: ${question}`,
    'Answer concisely and directly.'
  ].join('\n');

  return callGemini({
    apiKey,
    model,
    systemInstruction,
    parts: [{ text: prompt }],
    maxOutputTokens: 600
  });
}

async function testApiKey(apiKey, model) {
  return callGemini({
    apiKey,
    model,
    parts: [{ text: 'Reply with exactly: OK' }],
    maxOutputTokens: 32
  });
}

module.exports = {
  streamCircleSelection,
  askFollowUp,
  testApiKey
};
