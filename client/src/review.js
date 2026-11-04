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

export const TOP_REVIEWER_REP = 15;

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
/** A horizontal band of the rendered page around the pin, as base64 JPEG. */
export async function cropAroundPin(pageIndex, y) {
  const img = document.querySelectorAll('.viewer .page')[pageIndex]?.querySelector('img');
  if (!img || !img.complete) throw new Error('Scroll to that page first so it can be read.');
  const src = await loadImage(img.src);
  const w = src.naturalWidth, h = src.naturalHeight;
  const band = Math.max(h * 0.16, Math.min(h, w * 0.18));
  const top = Math.max(0, Math.min(h - band, y * h - band / 2));
  const scale = Math.min(1, 1400 / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(band * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, top, w, band, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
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
