function normWord(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getContentLines(ocrData) {
  if (!ocrData || !Array.isArray(ocrData.lines)) return [];
  const maxY = (ocrData.height || 1080) - 48;
  return ocrData.lines.filter(l => l.y > 0 && l.y < maxY && Array.isArray(l.words) && l.words.length > 0);
}

function buildVerbatimTimeline({ wordTimings, ocrData, granularity = 'word' }) {
  const lines = getContentLines(ocrData);
  if (!lines.length || !wordTimings.length) return [];

  const ocrWords = [];
  for (const line of lines) {
    for (let i = 0; i < line.words.length; i++) {
      const w = line.words[i];
      ocrWords.push({
        norm: normWord(w.text),
        x: w.x,
        y: w.y,
        bx: w.bx ?? (w.x - 16),
        by: w.by ?? (w.y - 10),
        bw: w.bw ?? 32,
        bh: w.bh ?? 20,
        lineNumber: line.lineNumber,
        lineStartX: line.startX,
        lineEndX: line.endX,
        lineY: line.y,
        lineBx: line.bx ?? line.startX,
        lineBy: line.by ?? (line.y - 10),
        lineBw: line.bw ?? Math.max(40, line.endX - line.startX),
        lineBh: line.bh ?? 22,
        isLineStart: i === 0,
        isLineEnd: i === line.words.length - 1
      });
    }
  }
  if (!ocrWords.length) return [];

  const events = [];
  let cursor = 0;
  let lastLine = -1;

  for (let i = 0; i < wordTimings.length; i++) {
    const spoken = wordTimings[i];
    const targetNorm = normWord(spoken.text);
    let matchedIdx = -1;

    if (targetNorm) {
      const limit = Math.min(ocrWords.length, cursor + 8);
      for (let j = cursor; j < limit; j++) {
        if (ocrWords[j].norm === targetNorm) {
          matchedIdx = j;
          break;
        }
      }
    }

    if (matchedIdx !== -1) {
      cursor = matchedIdx;
    } else {
      const ratio = wordTimings.length > 1 ? i / (wordTimings.length - 1) : 0;
      cursor = Math.min(ocrWords.length - 1, Math.round(ratio * (ocrWords.length - 1)));
    }

    const w = ocrWords[cursor];
    if (granularity === 'line') {
      if (w.lineNumber !== lastLine) {
        lastLine = w.lineNumber;
        events.push({
          tMs: spoken.tMs,
          x: w.lineStartX,
          y: w.lineY,
          bx: w.lineBx,
          by: w.lineBy,
          bw: w.lineBw,
          bh: w.lineBh
        });
      } else if (w.isLineEnd) {
        events.push({
          tMs: spoken.tMs,
          x: w.lineEndX,
          y: w.lineY,
          bx: w.lineBx,
          by: w.lineBy,
          bw: w.lineBw,
          bh: w.lineBh
        });
      }
    } else {
      events.push({
        tMs: spoken.tMs,
        x: w.x,
        y: w.y,
        bx: w.bx,
        by: w.by,
        bw: w.bw,
        bh: w.bh
      });
    }

    if (matchedIdx !== -1 && cursor + 1 < ocrWords.length) {
      cursor++;
    }
  }

  return events;
}

function buildAnchoredTimeline({ wordTimings, startLine, endLine, ocrData, granularity = 'word' }) {
  const allLines = getContentLines(ocrData);
  if (!allLines.length || !wordTimings.length) return [];

  let targetLines = allLines.filter(l => l.lineNumber >= startLine && l.lineNumber <= endLine);
  if (!targetLines.length) targetLines = allLines;

  const targets = [];
  for (const line of targetLines) {
    const lBx = line.bx ?? line.startX;
    const lBy = line.by ?? (line.y - 10);
    const lBw = line.bw ?? Math.max(40, line.endX - line.startX);
    const lBh = line.bh ?? 22;

    if (granularity === 'line') {
      targets.push({ x: line.startX, y: line.y, bx: lBx, by: lBy, bw: lBw, bh: lBh });
      if (line.words.length > 2) {
        const mid = line.words[Math.floor(line.words.length / 2)];
        targets.push({ x: mid.x, y: mid.y, bx: lBx, by: lBy, bw: lBw, bh: lBh });
      }
      if (line.endX !== line.startX) {
        targets.push({ x: line.endX, y: line.y, bx: lBx, by: lBy, bw: lBw, bh: lBh });
      }
    } else {
      for (const w of line.words) {
        targets.push({
          x: w.x,
          y: w.y,
          bx: w.bx ?? (w.x - 16),
          by: w.by ?? (w.y - 10),
          bw: w.bw ?? 32,
          bh: w.bh ?? 20
        });
      }
    }
  }

  if (!targets.length) return [];

  const firstT = wordTimings[0].tMs;
  const lastTiming = wordTimings[wordTimings.length - 1];
  const totalDur = Math.max(400, (lastTiming.tMs + (lastTiming.durationMs || 250)) - firstT);

  const events = [];
  for (let i = 0; i < targets.length; i++) {
    const frac = targets.length > 1 ? i / targets.length : 0;
    const tMs = Math.round(firstT + frac * totalDur);
    events.push({ tMs, ...targets[i] });
  }
  return events;
}

function findNewLinesAfterScroll(prevLines, nextLines) {
  const normLine = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const prevSet = new Set(
    (prevLines || []).map(l => normLine(l.text)).filter(t => t.length >= 4)
  );

  let lastOverlapIdx = -1;
  for (let i = 0; i < (nextLines || []).length; i++) {
    const t = normLine(nextLines[i].text);
    if (t.length >= 6 && prevSet.has(t)) {
      lastOverlapIdx = i;
    }
  }

  const candidates = lastOverlapIdx >= 0 && lastOverlapIdx < nextLines.length - 1
    ? nextLines.slice(lastOverlapIdx + 1)
    : (nextLines || []).filter(l => {
        const t = normLine(l.text);
        return t.length >= 4 && !prevSet.has(t);
      });

  const meaningful = candidates.filter(l => normLine(l.text).length >= 4);
  return {
    hasMore: meaningful.length >= 2 || candidates.reduce((acc, l) => acc + l.text.length, 0) >= 25,
    newLines: candidates
  };
}

module.exports = {
  getContentLines,
  buildVerbatimTimeline,
  buildAnchoredTimeline,
  findNewLinesAfterScroll
};
