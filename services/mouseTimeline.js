function normWord(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isIgnoredWindowTitle(title) {
  const t = String(title || '').trim();
  if (!t) return true;
  return /^(sunoo|volume control|task switching|notification center|search|windows shell experience host)$/i.test(t);
}

function getContentLines(ocrData, fgWin = null) {
  if (!ocrData || !Array.isArray(ocrData.lines)) return [];
  const screenW = ocrData.width || 1920;
  const screenH = ocrData.height || 1080;

  let winLeft = 0;
  let winTop = 0;
  let winRight = screenW;
  let winBottom = screenH - 52;

  const ignoreWin = fgWin && isIgnoredWindowTitle(fgWin.fgTitle);
  if (fgWin && !ignoreWin && fgWin.fgW >= 300 && fgWin.fgH >= 200) {
    winLeft = Math.max(0, fgWin.fgX || 0);
    winTop = Math.max(0, fgWin.fgY || 0);
    winRight = Math.min(screenW, winLeft + fgWin.fgW);
    winBottom = Math.min(screenH - 52, winTop + fgWin.fgH);
  }

  const winW = Math.max(300, winRight - winLeft);
  const inWindow = ocrData.lines.filter(l => {
    if (!Array.isArray(l.words) || !l.words.length) return false;
    const cx = Math.round((l.startX + l.endX) / 2);
    return cx >= winLeft && cx <= winRight && l.y >= winTop && l.y <= winBottom;
  });

  if (!inWindow.length) return [];

  // Strip top browser tabs, URL bar, bookmarks bar, or PDF toolbar (~118px from top of window)
  const topCutoff = winTop + 118;
  const belowChrome = inWindow.filter(l => l.y >= topCutoff);
  const pool = belowChrome.length >= 3 ? belowChrome : inWindow;

  // Detect and exclude narrow left sidebar (browser bookmarks, chat list, YouTube nav, PDF thumbnails)
  const sidebarCutoff = winLeft + Math.min(340, Math.round(winW * 0.23));
  const leftOnly = pool.filter(l => l.endX <= sidebarCutoff);
  const rightOrWide = pool.filter(l => l.endX > sidebarCutoff);

  if (leftOnly.length > 0 && rightOrWide.length >= 3) {
    const avgLeftWords = leftOnly.reduce((a, l) => a + l.words.length, 0) / leftOnly.length;
    const clearlySeparated = rightOrWide.filter(l => l.startX >= sidebarCutoff - 20).length >= Math.ceil(rightOrWide.length * 0.65);
    if (clearlySeparated || avgLeftWords <= 4.5) {
      return rightOrWide;
    }
  }

  return pool;
}

function getMainCropRect(lines, ocrData, fgWin = null) {
  const screenW = ocrData?.width || 1920;
  const screenH = ocrData?.height || 1080;

  let winLeft = 0;
  let winTop = 0;
  let winRight = screenW;
  let winBottom = screenH - 52;

  const ignoreWin = fgWin && isIgnoredWindowTitle(fgWin.fgTitle);
  if (fgWin && !ignoreWin && fgWin.fgW >= 300 && fgWin.fgH >= 200) {
    winLeft = Math.max(0, fgWin.fgX || 0);
    winTop = Math.max(0, fgWin.fgY || 0);
    winRight = Math.min(screenW, winLeft + fgWin.fgW);
    winBottom = Math.min(screenH - 52, winTop + fgWin.fgH);
  }

  if (!lines || !lines.length) {
    const topY = Math.min(winBottom - 100, winTop + 90);
    return { x: winLeft, y: topY, w: Math.max(200, winRight - winLeft), h: Math.max(150, winBottom - topY) };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = 0;
  let maxY = 0;

  for (const l of lines) {
    const lx = l.bx ?? l.startX;
    const ly = l.by ?? (l.y - 12);
    const rx = (l.bx !== undefined && l.bw !== undefined) ? (l.bx + l.bw) : l.endX;
    const by = (l.by !== undefined && l.bh !== undefined) ? (l.by + l.bh) : (l.y + 12);
    if (lx < minX) minX = lx;
    if (ly < minY) minY = ly;
    if (rx > maxX) maxX = rx;
    if (by > maxY) maxY = by;
  }

  const x = Math.max(winLeft, minX - 24);
  const y = Math.max(winTop + 114, minY - 16);
  const right = Math.min(winRight, Math.max(x + 240, maxX + 28));
  const bottom = Math.min(winBottom, Math.max(y + 180, maxY + 28));

  return {
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(right - x),
    h: Math.round(bottom - y)
  };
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

function tokenizeWords(s) {
  const stop = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'have', 'has', 'into', 'also', 'here', 'next', 'first', 'then', 'about', 'which', 'what', 'when', 'where', 'your', 'they', 'their']);
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !stop.has(w));
}

function groupTimingsIntoSentences(spokenText, wordTimings) {
  if (!wordTimings.length) return [];
  const rawSentences = String(spokenText || '')
    .split(/(?<=[.?!।])\s+/)
    .map(s => s.trim())
    .filter(Boolean);

  if (rawSentences.length <= 1) {
    return [{ text: spokenText || '', timings: wordTimings }];
  }

  const totalChars = rawSentences.reduce((a, s) => a + s.length, 0) || 1;
  const groups = [];
  let tCursor = 0;

  for (let i = 0; i < rawSentences.length; i++) {
    const s = rawSentences[i];
    const isLast = i === rawSentences.length - 1;
    const count = isLast
      ? wordTimings.length - tCursor
      : Math.max(1, Math.round((s.length / totalChars) * wordTimings.length));
    const slice = wordTimings.slice(tCursor, Math.min(wordTimings.length, tCursor + count));
    tCursor += slice.length;
    if (slice.length) {
      groups.push({ text: s, timings: slice });
    }
  }
  return groups.length ? groups : [{ text: spokenText || '', timings: wordTimings }];
}

function buildAnchoredTimeline({ spokenText = '', wordTimings, startLine, endLine, ocrData, granularity = 'word' }) {
  const allLines = getContentLines(ocrData);
  if (!allLines.length || !wordTimings.length) return [];

  let targetLines = allLines.filter(l => l.lineNumber >= startLine && l.lineNumber <= endLine);
  if (!targetLines.length) targetLines = allLines;

  // Match each spoken sentence monotonically to the best matching OCR line in range
  const sentences = groupTimingsIntoSentences(spokenText, wordTimings);
  const events = [];
  let lineCursor = 0;

  for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
    const sent = sentences[sIdx];
    const sentTokens = new Set(tokenizeWords(sent.text));
    const expectedIdx = sentences.length > 1
      ? Math.round((sIdx / (sentences.length - 1)) * (targetLines.length - 1))
      : 0;

    let bestIdx = Math.min(targetLines.length - 1, Math.max(lineCursor, expectedIdx));
    let bestScore = -1;

    for (let li = lineCursor; li < targetLines.length; li++) {
      const lineTokens = tokenizeWords(targetLines[li].text);
      let overlap = 0;
      for (const tok of lineTokens) {
        if (sentTokens.has(tok)) overlap++;
      }
      // Prefer keyword match while staying close to monotonic forward progress
      const distPenalty = Math.abs(li - expectedIdx) * 0.25;
      const score = overlap * 2 - distPenalty;
      if (overlap > 0 && score > bestScore) {
        bestScore = score;
        bestIdx = li;
      }
    }

    // Advance cursor gently across the matched line(s) for this sentence
    const spanEnd = Math.min(
      targetLines.length - 1,
      Math.max(bestIdx, sIdx === sentences.length - 1 ? targetLines.length - 1 : bestIdx)
    );

    const activeLines = targetLines.slice(lineCursor, spanEnd + 1);
    const linesToVisit = activeLines.length ? activeLines : [targetLines[bestIdx]];
    lineCursor = Math.min(targetLines.length - 1, spanEnd + 1);

    const tStart = sent.timings[0].tMs;
    const lastT = sent.timings[sent.timings.length - 1];
    const tDur = Math.max(300, (lastT.tMs + (lastT.durationMs || 220)) - tStart);

    for (let k = 0; k < linesToVisit.length; k++) {
      const line = linesToVisit[k];
      const lBx = line.bx ?? line.startX;
      const lBy = line.by ?? (line.y - 10);
      const lBw = line.bw ?? Math.max(40, line.endX - line.startX);
      const lBh = line.bh ?? 22;

      const sliceStart = tStart + (k / linesToVisit.length) * tDur;
      const sliceDur = tDur / linesToVisit.length;

      if (granularity === 'line' || sentTokens.size > 0) {
        // Clean full-line highlight bar with smooth start -> mid -> end mouse glide
        events.push({
          tMs: Math.round(sliceStart),
          x: line.startX,
          y: line.y,
          bx: lBx,
          by: lBy,
          bw: lBw,
          bh: lBh
        });
        if (line.words.length > 2) {
          const mid = line.words[Math.floor(line.words.length / 2)];
          events.push({
            tMs: Math.round(sliceStart + sliceDur * 0.5),
            x: mid.x,
            y: mid.y,
            bx: lBx,
            by: lBy,
            bw: lBw,
            bh: lBh
          });
        }
      } else {
        for (let wi = 0; wi < line.words.length; wi++) {
          const w = line.words[wi];
          events.push({
            tMs: Math.round(sliceStart + (wi / line.words.length) * sliceDur),
            x: w.x,
            y: w.y,
            bx: lBx,
            by: lBy,
            bw: lBw,
            bh: lBh
          });
        }
      }
    }
  }

  return events;
}

function analyzeScreenChange(prevLines, nextLines) {
  const normLine = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const prevMeaningful = (prevLines || []).filter(l => normLine(l.text).length >= 4);
  const nextMeaningful = (nextLines || []).filter(l => normLine(l.text).length >= 4);

  if (!nextMeaningful.length) {
    return { screenChanged: false, hasMore: false, newLines: [] };
  }
  if (!prevMeaningful.length) {
    return { screenChanged: true, hasMore: true, newLines: nextLines };
  }

  const prevMap = new Map();
  for (const l of prevMeaningful) {
    const t = normLine(l.text);
    if (!prevMap.has(t)) prevMap.set(t, l.y);
  }

  let samePosCount = 0;
  let shiftedCount = 0;
  let newCount = 0;
  let lastOverlapIdx = -1;

  for (let i = 0; i < nextLines.length; i++) {
    const t = normLine(nextLines[i].text);
    if (t.length < 4) continue;
    if (prevMap.has(t)) {
      const prevY = prevMap.get(t);
      if (Math.abs(nextLines[i].y - prevY) <= 18) samePosCount++;
      else shiftedCount++;
      if (t.length >= 6) lastOverlapIdx = i;
    } else {
      newCount++;
    }
  }

  const totalNext = Math.max(1, nextMeaningful.length);
  const sameRatio = samePosCount / totalNext;
  const screenChanged = !(sameRatio >= 0.72 && newCount <= 1 && shiftedCount <= 1);

  if (!screenChanged) {
    return { screenChanged: false, hasMore: false, newLines: [] };
  }

  let newLines;
  if (lastOverlapIdx >= 0 && lastOverlapIdx < nextLines.length - 1) {
    newLines = nextLines.slice(lastOverlapIdx + 1);
  } else if (lastOverlapIdx === -1) {
    // User scrolled past entire previous page — read everything currently visible
    newLines = nextLines;
  } else {
    newLines = nextLines.filter(l => {
      const t = normLine(l.text);
      return t.length >= 4 && !prevMap.has(t);
    });
  }

  const meaningfulNew = newLines.filter(l => normLine(l.text).length >= 4);
  const hasMore = meaningfulNew.length >= 2 || newLines.reduce((acc, l) => acc + l.text.length, 0) >= 25;
  return { screenChanged: true, hasMore, newLines };
}

function findNewLinesAfterScroll(prevLines, nextLines) {
  return analyzeScreenChange(prevLines, nextLines);
}

module.exports = {
  isIgnoredWindowTitle,
  getContentLines,
  getMainCropRect,
  buildVerbatimTimeline,
  buildAnchoredTimeline,
  findNewLinesAfterScroll,
  analyzeScreenChange
};
