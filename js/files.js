// Turns what the person picks (photos, scans, PDF) into JPEG pages that can be stored
// and shown to Claude. A PDF is rendered page by page in the browser, and its text layer is kept.

const PDFJS = new URL('../vendor/pdfjs/', import.meta.url).href;
const MAX_EDGE = 2200;

export const MAX_FILES = 12;
export const PDF_TEXT_MAX = 24000;   // characters of a PDF's own text that are kept and shown to Claude
export const MAX_PAGES = 20;     // pages kept per entry, across all its files (a PDF included)
const MAX_BATCHES = 4;    // calls to Claude for one document, at most
export const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,application/pdf';

const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
const isImage = (f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type);
export const accepted = (f) => isPdf(f) || isImage(f);

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('script'));
    document.head.append(s);
  });
}

let pdfReady;
function pdfjs() {
  // The worker script is loaded on the page itself: pdf.js then parses on the main thread,
  // which is enough for a lab report and needs no cross-origin worker.
  pdfReady ||= loadScript(PDFJS + 'pdf.min.js').then(() => loadScript(PDFJS + 'pdf.worker.min.js')).then(() => window.pdfjsLib);
  pdfReady.catch(() => { pdfReady = null; });
  return pdfReady;
}

const toBlob = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/jpeg', 0.86);
});

async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall through */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

function draw(source, sx, sy, sw, sh, maxEdge) {
  const k = Math.min(1, maxEdge / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function imagePage(file) {
  const src = await decode(file);
  const w = src.width || src.naturalWidth, hgt = src.height || src.naturalHeight;
  const canvas = draw(src, 0, 0, w, hgt, MAX_EDGE);
  src.close?.();
  return { blob: await toBlob(canvas), w: canvas.width, h: canvas.height, name: file.name || 'foto' };
}

async function pdfPages(file, onProgress, room) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: await file.arrayBuffer(), verbosity: 0 }).promise;
  const total = doc.numPages;
  const count = Math.min(total, room);
  const pages = [];
  let text = '';
  for (let i = 1; i <= count; i++) {
    onProgress?.(`Preparando la página ${i} de ${count}`);
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 1700 / base.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    pages.push({ blob: await toBlob(canvas), w: canvas.width, h: canvas.height, name: `${file.name || 'documento.pdf'} · pág. ${i}` });
    const content = await page.getTextContent();
    text += content.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('') + '\n\n';
  }
  await doc.destroy?.();
  return { pages, text: text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), skipped: total - count };
}

/** Resolves { pages: [{blob, w, h, name}], text, skippedPages }. Throws {code:'pdf'|'image', name}. */
export async function prepareFiles(files, onProgress) {
  const pages = [];
  let text = '';
  let skippedPages = 0;
  for (const file of files) {
    const room = MAX_PAGES - pages.length;
    if (isPdf(file)) {
      try {
        const r = await pdfPages(file, onProgress, Math.max(0, room));
        pages.push(...r.pages);
        if (r.text) text += r.text + '\n\n';
        skippedPages += r.skipped;
      } catch {
        throw { code: 'pdf', name: file.name };
      }
    } else if (room <= 0) {
      skippedPages += 1;
    } else {
      onProgress?.('Preparando las fotos');
      try { pages.push(await imagePage(file)); } catch { throw { code: 'image', name: file.name }; }
    }
  }
  // Text that does not fit is cut where it can be seen: the mark says how much is missing.
  const whole = text.trim();
  return { pages, text: whole.length > PDF_TEXT_MAX ? `${whole.slice(0, PDF_TEXT_MAX)}… [texto recortado: ${whole.length - PDF_TEXT_MAX} caracteres más]` : whole, skippedPages };
}

/**
 * Groups the pages into the calls Claude needs to read them all: each call takes up to
 * `maxCount` images. A short document goes in one call, with tall pages cut into two
 * overlapping halves so small print stays legible.
 * Resolves { batches: Blob[][], covered } where `covered` is how many pages get read.
 */
export async function batchesFor(pages, maxCount) {
  const room = Math.max(1, maxCount || 4);
  if (pages.length * 2 <= room) {
    const out = [];
    for (const p of pages) {
      if (p.h < p.w * 1.15) { out.push(p.blob); continue; }
      const bmp = await createImageBitmap(p.blob);
      const part = Math.round(p.h * 0.55);
      out.push(await toBlob(draw(bmp, 0, 0, p.w, part, MAX_EDGE)));
      out.push(await toBlob(draw(bmp, 0, p.h - part, p.w, part, MAX_EDGE)));
      bmp.close?.();
    }
    return { batches: [out], covered: pages.length };
  }
  const batches = [];
  for (let i = 0; i < pages.length && batches.length < MAX_BATCHES; i += room) batches.push(pages.slice(i, i + room).map((p) => p.blob));
  return { batches, covered: Math.min(pages.length, room * MAX_BATCHES) };
}

/** Fetches stored pages back as blobs, to read again a document saved earlier. */
export async function storedBlobs(fileRefs, getBlob) {
  const out = [];
  for (const f of fileRefs) out.push({ blob: await getBlob(f.id), w: f.w || 0, h: f.h || 0, name: f.name });
  return out;
}
