const path = require('path');

let pdfjsPromise = null;

async function getPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsPromise;
}

async function extractPdfPages(buffer) {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });
  const doc = await loadingTask.promise;
  const totalPages = doc.numPages;
  const pages = [];

  for (let i = 1; i <= totalPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let lines = [];
    let currentLine = '';

    for (const item of content.items) {
      if (typeof item.str !== 'string') continue;
      currentLine += item.str;
      if (item.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
      } else if (item.str && !item.str.endsWith(' ')) {
        currentLine += ' ';
      }
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    pages.push({
      pageNumber: i,
      text,
      isLowText: text.length < 25
    });
  }

  await doc.destroy();
  return { totalPages, pages };
}

module.exports = { extractPdfPages };
