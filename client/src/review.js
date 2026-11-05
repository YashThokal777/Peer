// Roast-my-resume helpers shared by the composer and the review page:
// labels, the keyword check, page crops for AI rewrites, redaction and the
// downloadable feedback PDF. pdfjs and pdf-lib load lazily, only when used.
import { colorFor } from './lib.js';

export const TAGS = {
  typo: 'Typo',
  impact: 'Impact',
  formatting: 'Formatting',
  too_long: 'Too long',
  strength: 'Strong point',
};
export const TAG_KEYS = Object.keys(TAGS);

export const ROAST = {
  gentle: { label: 'Gentle', hint: 'Be kind. Lead with what works.' },
  honest: { label: 'Honest', hint: 'Direct and specific. No padding.' },
  brutal: { label: 'Brutal', hint: 'No sugarcoating. Call out every weak line.' },
};

export const SCORE_KEYS = ['clarity', 'impact', 'format', 'relevance'];
export const SCORE_LABELS = { clarity: 'Clarity', impact: 'Impact', format: 'Format', relevance: 'Relevance' };


async function pdfjs() {
  const lib = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  lib.GlobalWorkerOptions.workerSrc = workerUrl;
  return lib;
}

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('Could not load the image'));
  img.src = src;
});

// ---------- keyword check ----------
const STOP = new Set(`a about above after again all also am an and any are as at be because been before being below
between both but by can could did do does doing down during each etc few for from further had has have having he her
here hers him his how i if in into is it its itself just like make me more most must my no nor not now of off on once
only or other our ours out over own per plus same she should so some such than that the their them then there these
they this those through to too under until up us very via was we well were what when where which while who whom why
will with within without would you your yours able across ability work working works team teams role roles job jobs
year years experience experienced strong great good excellent new using use used including include includes based
skills skill knowledge understanding environment company candidate candidates ideal looking join help ensure across
responsibilities requirements required preferred bonus nice plus day days build building built drive own owning
opportunity opportunities apply applying applicant position company's we're you'll you're it's what's`.split(/\s+/));

/** Terms a job description cares about: repeated words and named tools. */
export function jdTerms(jd, max = 24) {
  const counts = new Map();
  const words = jd.match(/[A-Za-z][A-Za-z0-9+#./-]*[A-Za-z0-9+#]|[A-Za-z]/g) || [];
  for (const raw of words) {
    const w = raw.replace(/[./-]+$/, '');
    const key = w.toLowerCase();
    if (STOP.has(key)) continue;
    const isAcronym = /^[A-Z0-9+#]{2,6}$/.test(w);
    if (key.length < 3 && !isAcronym) continue;
    const named = /^[A-Z]/.test(w) || /[+#.]/.test(w) || isAcronym;
    const cur = counts.get(key) || { term: w, n: 0, named: false };
    cur.n += 1;
    cur.named ||= named;
    counts.set(key, cur);
  }
  return [...counts.values()]
    .map((c) => ({ ...c, score: c.n + (c.named ? 1.5 : 0) }))
    .filter((c) => c.n > 1 || c.named)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((c) => c.term);
}

export function keywordGap(jd, resumeText) {
  const text = ` ${resumeText.toLowerCase().replace(/\s+/g, ' ')} `;
  const esc = (s) => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = (t) => new RegExp(`(^|[^a-z0-9])${esc(t)}([^a-z0-9]|$)`).test(text);
  // "APIs" in the job post should match "API" in the resume, and the reverse.
  const has = (t) => word(t) || (/s$/i.test(t) && t.length > 3 && word(t.slice(0, -1))) || word(`${t}s`);
  const terms = jdTerms(jd);
  return { found: terms.filter(has), missing: terms.filter((t) => !has(t)) };
}

/** All text in a PDF, or null for images and flattened PDFs. */
export async function documentText(post) {
  if (post.asset_mime !== 'application/pdf') return null;
  const lib = await pdfjs();
  const doc = await lib.getDocument(post.image_url).promise;
  try {
    let out = '';
    for (let i = 1; i <= Math.min(doc.numPages, 20); i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      out += tc.items.map((it) => it.str).join(' ') + '\n';
    }
    return out.trim() ? out : null;
  } finally {
    doc.destroy();
  }
}

// ---------- AI rewrite crop ----------
/** A horizontal band of the rendered page around the pin, plus where the pin sits in it (px). */
async function cropCanvas(pageIndex, x, y, maxWidth = 1400) {
  const img = document.querySelectorAll('.viewer .page')[pageIndex]?.querySelector('img');
  if (!img || !img.complete) throw new Error('Scroll to that page first so it can be read.');
  const src = await loadImage(img.src);
  const w = src.naturalWidth, h = src.naturalHeight;
  const band = Math.max(h * 0.16, Math.min(h, w * 0.18));
  const top = Math.max(0, Math.min(h - band, y * h - band / 2));
  const scale = Math.min(1, maxWidth / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(band * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, top, w, band, 0, 0, c.width, c.height);
  return { canvas: c, pinX: x * c.width, pinY: (y * h - top) * scale };
}

/** A horizontal band of the rendered page around the pin, as base64 JPEG. */
export async function cropAroundPin(pageIndex, y) {
  const { canvas } = await cropCanvas(pageIndex, 0.5, y);
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
}

// ---------- AI rewrite text ----------
// Pick the line under the pin, plus a couple of lines above and below in the same
// column. Lines are { text, x0, x1, cy } in one coordinate space with the pin.
function pickLines(lines, px, py, { lineGap, colPad }) {
  const usable = lines.filter((l) => l.text.trim().length > 1);
  if (!usable.length) return null;
  const score = (l) => {
    const dx = px < l.x0 - colPad ? l.x0 - px : px > l.x1 + colPad ? px - l.x1 : 0;
    return Math.abs(l.cy - py) + dx * 0.25;
  };
  const best = usable.reduce((a, b) => (score(b) < score(a) ? b : a));
  if (Math.abs(best.cy - py) > lineGap * 3) return null; // the pin isn't on any text
  const sameColumn = usable
    .filter((l) => l !== best && l.x1 > best.x0 - colPad && l.x0 < best.x1 + colPad)
    .sort((a, b) => a.cy - b.cy);
  const above = sameColumn.filter((l) => l.cy < best.cy).slice(-2);
  const below = sameColumn.filter((l) => l.cy > best.cy).slice(0, 2);
  return {
    pinnedText: best.text.trim(),
    nearbyText: [...above, ...below].map((l) => l.text.trim()).join('\n'),
  };
}

// Text layer of one PDF page, grouped into lines (split at wide gaps, so two
// columns stay apart). Coordinates are fractions of the page.
async function pdfLines(url, pageIndex) {
  const lib = await pdfjs();
  const doc = await lib.getDocument(url).promise;
  try {
    const page = await doc.getPage(pageIndex + 1);
    const vp = page.getViewport({ scale: 1 });
    const items = (await page.getTextContent()).items
      .filter((it) => it.str && it.str.trim())
      .map((it) => {
        const t = lib.Util.transform(vp.transform, it.transform);
        const fh = Math.hypot(t[2], t[3]) || 10;
        return { str: it.str, x0: t[4] / vp.width, x1: (t[4] + it.width) / vp.width, cy: (t[5] - fh * 0.35) / vp.height, fh: fh / vp.height };
      })
      .sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
    const rows = [];
    for (const it of items) {
      const row = rows.at(-1);
      if (row && Math.abs(row.cy - it.cy) < Math.max(row.fh, it.fh) * 0.5) row.items.push(it);
      else rows.push({ cy: it.cy, fh: it.fh, items: [it] });
    }
    const lines = [];
    for (const row of rows) {
      row.items.sort((a, b) => a.x0 - b.x0);
      let cur = null;
      for (const it of row.items) {
        if (cur && it.x0 - cur.x1 < 0.06) {
          cur.text += (/\s$/.test(cur.text) || it.x0 - cur.x1 < 0.002 ? '' : ' ') + it.str;
          cur.x1 = Math.max(cur.x1, it.x1);
        } else {
          cur = { text: it.str, x0: it.x0, x1: it.x1, cy: row.cy };
          lines.push(cur);
        }
      }
    }
    return lines;
  } finally {
    doc.destroy();
  }
}

let ocrWorker = null;
// OCR runs in the browser; nothing is uploaded. The engine and English data
// (a few MB) download the first time someone asks for a suggestion.
const getOcr = () => (ocrWorker ??= import('tesseract.js').then(({ createWorker }) => createWorker('eng')));

async function ocrLines(pageIndex, x, y) {
  const { canvas, pinX, pinY } = await cropCanvas(pageIndex, x, y, 1800);
  const worker = await getOcr();
  const { data } = await worker.recognize(canvas);
  const raw = data.lines || (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  const lines = raw
    .filter((l) => l.confidence === undefined || l.confidence > 40)
    .map((l) => ({ text: l.text.replace(/\s+/g, ' '), x0: l.bbox.x0, x1: l.bbox.x1, cy: (l.bbox.y0 + l.bbox.y1) / 2 }));
  return { lines, pinX, pinY, lineGap: canvas.height / 14 };
}

/**
 * The words a pin points at: { pinnedText, nearbyText, source }. Reads the PDF's
 * own text when it has some (exact), and falls back to OCR for images and PDFs
 * that were flattened when personal details were hidden.
 */
export async function textAroundPin(post, pin) {
  if (post.asset_mime === 'application/pdf') {
    try {
      const lines = await pdfLines(post.image_url, pin.page);
      if (lines.length > 3) {
        const hit = pickLines(lines, pin.x, pin.y, { lineGap: 0.012, colPad: 0.03 });
        return hit ? { ...hit, source: 'pdf' } : { pinnedText: '', nearbyText: '', source: 'pdf' };
      }
    } catch (err) {
      console.warn('[rewrite] PDF text unavailable, using OCR', err);
    }
  }
  const { lines, pinX, pinY, lineGap } = await ocrLines(pin.page, pin.x, pin.y);
  const hit = pickLines(lines, pinX, pinY, { lineGap, colPad: 40 });
  return hit ? { ...hit, source: 'ocr' } : { pinnedText: '', nearbyText: '', source: 'ocr' };
}

// ---------- redaction ----------
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(\+?\d[\d\s().-]{7,}\d)/;
const LINK = /(linkedin\.com|github\.com|https?:\/\/|www\.)\S*/i;

/**
 * Render a file for redaction. Returns pages as canvases plus suggested boxes
 * (normalised 0..1) over emails, phone numbers, profile links and, on page 1,
 * the largest line of text, which is usually the name.
 */
export async function prepareRedaction(file) {
  const url = URL.createObjectURL(file);
  try {
    if (file.type !== 'application/pdf') {
      const img = await loadImage(url);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return { kind: 'image', pages: [c], boxes: [] };
    }
    const lib = await pdfjs();
    const doc = await lib.getDocument(url).promise;
    const pages = [], boxes = [];
    let measure = null;
    for (let i = 1; i <= Math.min(doc.numPages, 10); i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(2, 1600 / base.width) });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      pages.push(c);
      const tc = await page.getTextContent();
      let biggest = null;
      for (const it of tc.items) {
        if (!it.str?.trim()) continue;
        const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
        const fh = Math.hypot(it.transform[2], it.transform[3]) * vp.scale;
        const box = { page: i - 1, x: x / vp.width, y: (y - fh) / vp.height, w: (it.width * vp.scale) / vp.width, h: (fh * 1.25) / vp.height };
        // Box only the matched part of the line, so "Peer (github.com/ada/peer)" keeps "Peer".
        const contact = new RegExp(`${EMAIL.source}|${PHONE.source}|${LINK.source}`, 'gi');
        const ctx = measure ??= document.createElement('canvas').getContext('2d');
        ctx.font = `${fh}px ${it.fontName && tc.styles[it.fontName]?.fontFamily || 'sans-serif'}`;
        const full = ctx.measureText(it.str).width || 1;
        for (const m of it.str.matchAll(contact)) {
          const start = ctx.measureText(it.str.slice(0, m.index)).width / full;
          const span = ctx.measureText(m[0]).width / full;
          boxes.push({ ...box, x: box.x + box.w * start, w: box.w * span, why: 'contact' });
        }
        if (i === 1 && (!biggest || fh > biggest.fh)) biggest = { ...box, fh };
      }
      if (biggest) { const { fh, ...b } = biggest; boxes.push({ ...b, why: 'name' }); }
    }
    doc.destroy();
    return { kind: 'pdf', pages, boxes: boxes.map((b, n) => ({ ...b, id: n, x: Math.max(0, b.x - 0.004), w: Math.min(1, b.w + 0.008) })) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Burn the boxes in and return a new File. PDFs are rebuilt from page images,
 * so the hidden text is really gone (a black box over live text isn't enough).
 */
export async function applyRedaction(prepared, boxes, file) {
  const flat = prepared.pages.map((src, i) => {
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(src, 0, 0);
    ctx.fillStyle = '#000';
    for (const b of boxes.filter((b) => b.page === i)) ctx.fillRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height);
    return c;
  });
  const base = file.name.replace(/\.[^.]+$/, '');
  if (prepared.kind === 'image') {
    const blob = await new Promise((r) => flat[0].toBlob(r, 'image/png'));
    return new File([blob], `${base}-redacted.png`, { type: 'image/png' });
  }
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  for (const c of flat) {
    const jpg = await pdf.embedJpg(c.toDataURL('image/jpeg', 0.92));
    const width = 612, height = (c.height / c.width) * width;
    pdf.addPage([width, height]).drawImage(jpg, { x: 0, y: 0, width, height });
  }
  return new File([await pdf.save()], `${base}-redacted.pdf`, { type: 'application/pdf' });
}

// ---------- feedback PDF ----------
// Standard PDF fonts only cover Latin-1; swap the common typographic characters
// and drop anything else rather than failing the whole download.
const latin1 = (s = '') => s
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/•/g, '-')
  .replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, '');

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

async function renderPages(post) {
  if (post.asset_mime !== 'application/pdf') {
    const img = await loadImage(post.image_url);
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return [c];
  }
  const lib = await pdfjs();
  const doc = await lib.getDocument(post.image_url).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(2, 1400 / base.width) });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    out.push(c);
  }
  doc.destroy();
  return out;
}

/** The document with numbered pins drawn on, followed by every thread. */
export async function buildFeedbackPdf({ post, pins, numbers, comments, scores }) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pages = await renderPages(post);

  for (const [i, c] of pages.entries()) {
    const ctx = c.getContext('2d');
    const r = Math.max(11, c.width * 0.014);
    for (const p of pins.filter((p) => p.page === i)) {
      const cx = p.x * c.width, cy = p.y * c.height;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = p.resolved ? '#8a8a85' : colorFor(p.created_by); ctx.fill();
      ctx.lineWidth = r * 0.18; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `700 ${r * 1.05}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(numbers[p.id] ?? ''), cx, cy + r * 0.05);
    }
    const jpg = await pdf.embedJpg(c.toDataURL('image/jpeg', 0.9));
    const width = 612, height = (c.height / c.width) * width;
    pdf.addPage([width, height]).drawImage(jpg, { x: 0, y: 0, width, height });
  }

  // Threads, as wrapped text pages.
  const W = 612, H = 792, M = 54, maxW = W - M * 2;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const ink = rgb(0.1, 0.1, 0.1), muted = rgb(0.42, 0.42, 0.4);
  const line = (text, { f = font, size = 10.5, color = ink, indent = 0, gap = 4 } = {}) => {
    const words = latin1(text).split(/\s+/);
    let cur = '';
    const flush = () => {
      if (y < M + size) { page = pdf.addPage([W, H]); y = H - M; }
      page.drawText(cur, { x: M + indent, y: y - size, size, font: f, color });
      y -= size + gap; cur = '';
    };
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > maxW - indent && cur) flush();
      cur = cur ? `${cur} ${w}` : w;
    }
    if (cur) flush();
  };

  line(post.title || 'Feedback', { f: bold, size: 18, gap: 8 });
  line(`Version ${post.version || 1} · exported ${new Date().toLocaleDateString()}`, { color: muted, gap: 12 });
  if (scores?.avg) {
    line(`Scorecard (${scores.count} ${scores.count === 1 ? 'reviewer' : 'reviewers'}): ` +
      SCORE_KEYS.map((k) => `${SCORE_LABELS[k]} ${scores.avg[k]}/5`).join(', '), { gap: 12 });
  }
  const byTime = (a, b) => (a.created_at < b.created_at ? -1 : 1);
  for (const p of [...pins].sort((a, b) => (numbers[a.id] ?? 0) - (numbers[b.id] ?? 0))) {
    const thread = comments.filter((c) => c.pin_id === p.id).sort(byTime);
    const root = thread.find((c) => !c.parent_comment_id);
    y -= 6;
    line(`#${numbers[p.id]}  Page ${p.page + 1}${p.tag ? ` · ${TAGS[p.tag]}` : ''}${p.resolved ? ' · Resolved' : ''}`, { f: bold, size: 11.5 });
    for (const c of thread) {
      const who = c.is_ai ? 'AI suggestion' : c.author_name || 'Deleted user';
      line(`${who}: ${c.text}`, { indent: c === root ? 0 : 14, color: c === root ? ink : muted });
    }
  }
  const general = comments.filter((c) => !c.pin_id && !c.pending).sort(byTime);
  if (general.length) {
    y -= 8;
    line('General comments', { f: bold, size: 12 });
    for (const c of general) line(`${c.author_name || 'Deleted user'}: ${c.text}`);
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
