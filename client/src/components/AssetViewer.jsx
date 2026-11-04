// Renders a resume / deck (image or multi-page PDF) with positioned pins,
// a draft-comment popover, and other viewers' live cursors.
// Coordinates are always normalised (0..1) to the rendered page box, so a
// pin dropped on a phone lands on the same word on a 4K monitor.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { colorFor, throttle } from '../lib.js';
import { useCursors } from '../cursors.js';
import { Icon, Spinner } from './ui.jsx';
import { TAGS } from '../review.js';

const MAX_PDF_PAGES = 40;
const MAX_RENDER_WIDTH = 2400;

/**
 * Page geometry is known up front (cheap); pixels are rendered lazily, only
 * for pages near the viewport, at the size they are actually displayed.
 */
function usePages(post) {
  const [pages, setPages] = useState(null); // [{ w, h, src? }]
  const [error, setError] = useState('');
  const docRef = useRef(null);
  const urls = useRef([]);
  const inFlight = useRef(new Set());
  const isPdf = post.asset_mime === 'application/pdf';

  useEffect(() => {
    let cancelled = false;
    setPages(null); setError('');

    if (!isPdf) {
      const img = new Image();
      img.onload = () => !cancelled && setPages([{ src: post.image_url, w: img.naturalWidth, h: img.naturalHeight }]);
      img.onerror = () => !cancelled && setError('This image could not be loaded. Try refreshing the page.');
      img.src = post.image_url;
      return () => { cancelled = true; };
    }

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const doc = await pdfjs.getDocument(post.image_url).promise;
        if (cancelled) return doc.destroy();
        docRef.current = doc;
        const n = Math.min(doc.numPages, MAX_PDF_PAGES);
        const sizes = [];
        for (let i = 1; i <= n; i++) {
          const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
          sizes.push({ w: vp.width, h: vp.height });
        }
        if (!cancelled) setPages(sizes);
      } catch (err) {
        console.error(err);
        if (!cancelled) setError('This PDF could not be opened. It may be damaged or password-protected.');
      }
    })();

    return () => {
      cancelled = true;
      docRef.current?.destroy();
      docRef.current = null;
      urls.current.forEach((u) => URL.revokeObjectURL(u));
      urls.current = [];
      inFlight.current.clear();
    };
  }, [post.image_url, isPdf]);

  const renderPage = useCallback(async (index, displayWidth) => {
    const doc = docRef.current;
    if (!doc || inFlight.current.has(index)) return;
    inFlight.current.add(index);
    try {
      const page = await doc.getPage(index + 1);
      const base = page.getViewport({ scale: 1 });
      const target = Math.min(MAX_RENDER_WIDTH, Math.ceil(displayWidth * (window.devicePixelRatio || 1)));
      const viewport = page.getViewport({ scale: target / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (docRef.current !== doc) return; // unmounted or switched document
      const src = URL.createObjectURL(blob);
      urls.current.push(src);
      setPages((ps) => ps && ps.map((p, i) => (i === index ? { ...p, src } : p)));
    } catch (err) {
      console.error(err);
      inFlight.current.delete(index); // allow a retry on the next intersection
    }
  }, []);

  return { pages, error, renderPage, isPdf };
}

function CursorLayer({ page, meId }) {
  const cursors = useCursors();
  return Object.values(cursors).filter((c) => c.page === page && c.userId !== meId).map((c) => (
    <div key={c.userId} className="cursor" aria-hidden="true" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, '--c': colorFor(c.userId) }}>
      <svg width="16" height="16" viewBox="0 0 16 16"><path d="M1 1l5 14 2-6 6-2z" fill="var(--c)" stroke="var(--on-ink)" strokeWidth="1" /></svg>
      <span>{c.name}</span>
    </div>
  ));
}

const clamp01 = (n) => Math.min(1, Math.max(0, n));

function Page({ index, total, pg, isPdf, renderPage, children, canComment, onPlace, onRequireAuth, onPointer, locked, readOnly }) {
  const ref = useRef(null);
  const [marker, setMarker] = useState(null); // keyboard placement crosshair

  // Lazy render when near the viewport.
  useEffect(() => {
    if (!isPdf || pg.src) return;
    const el = ref.current;
    const io = new IntersectionObserver((es) => {
      if (es[0].isIntersecting) renderPage(index, el.clientWidth);
    }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [isPdf, pg.src, index, renderPage]);

  const pos = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  };

  function onKeyDown(e) {
    if (readOnly) return;
    if (e.target !== e.currentTarget) return; // keys inside pins / popover are theirs
    const step = e.shiftKey ? 0.1 : 0.02;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      // Functional update: fast key repeats must each move from the latest spot.
      setMarker((m) => { const c = m || { x: 0.5, y: 0.5 }; return { x: clamp01(c.x + dx), y: clamp01(c.y + dy) }; });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!canComment) return onRequireAuth();
      onPlace({ page: index, ...(marker || { x: 0.5, y: 0.5 }) });
    }
  }

  const label = readOnly ? `Previous version, page ${index + 1} of ${total}` : `Page ${index + 1} of ${total}. ${canComment
    ? 'To comment by keyboard, move the marker with the arrow keys (Shift for bigger steps) and press Enter.'
    : 'Sign in to comment.'}`;

  return (
    <div
      ref={ref}
      className={`page ${canComment ? 'can-comment' : ''}`}
      style={{ aspectRatio: `${pg.w} / ${pg.h}` }}
      tabIndex={0}
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      onFocus={(e) => !readOnly && e.target === e.currentTarget && !marker && setMarker({ x: 0.5, y: 0.5 })}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setMarker(null)}
      onClick={(e) => {
        if (readOnly) return;
        if (!canComment) return onRequireAuth();
        if (locked) return; // a half-written comment stays put
        onPlace({ page: index, ...pos(e) });
      }}
      onMouseMove={(e) => onPointer({ page: index, ...pos(e) })}
    >
      {pg.src
        ? <img src={pg.src} alt="" draggable={false} />
        : <div className="page-loading"><Spinner /></div>}
      {total > 1 && <span className="page-no" aria-hidden="true">{index + 1} / {total}</span>}
      {marker && <span className="kb-marker" aria-hidden="true" style={{ left: `${marker.x * 100}%`, top: `${marker.y * 100}%` }} />}
      {children}
    </div>
  );
}

export default function AssetViewer({
  post, pins, numbers, pinLabels, activePinId, onSelectPin, canComment, onRequireAuth,
  draft, setDraft, onSubmitDraft, meId, onCursor, showResolved, readOnly,
}) {
  const { pages, error, renderPage, isPdf } = usePages(post);
  const pinRefs = useRef({});
  const sendCursor = useMemo(() => throttle(onCursor, 40), [onCursor]);

  // Scroll the active pin into view when selected from the side panel.
  useEffect(() => {
    if (activePinId) pinRefs.current[activePinId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activePinId]);

  const place = useCallback((p) => { setDraft({ ...p, text: '' }); onSelectPin(null); }, [setDraft, onSelectPin]);

  if (error) return <div className="viewer-error" role="alert">{error}</div>;
  if (!pages) return <div className="viewer-loading"><Spinner /> Opening document…</div>;

  return (
    <div className="viewer">
      {pages.map((pg, i) => (
        <Page
          key={i} index={i} total={pages.length} pg={pg} isPdf={isPdf} renderPage={renderPage}
          canComment={canComment} onPlace={place} onRequireAuth={onRequireAuth} onPointer={sendCursor}
          locked={!!draft?.text?.trim()} readOnly={readOnly}
        >
          {pins.filter((p) => p.page === i && (showResolved || !p.resolved || p.id === activePinId)).map((p) => (
            <button
              key={p.id}
              ref={(el) => (pinRefs.current[p.id] = el)}
              className={`pin ${p.id === activePinId ? 'active' : ''} ${p.resolved ? 'resolved' : ''} ${p.pending ? 'pending' : ''}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, '--c': colorFor(p.created_by) }}
              onClick={(e) => { e.stopPropagation(); if (!readOnly) { onSelectPin(p.id); setDraft(null); } }}
              aria-label={pinLabels[p.id] || `Comment ${numbers[p.id] ?? ''}`}
              aria-pressed={p.id === activePinId}
            >
              <span aria-hidden="true">{numbers[p.id] ?? '·'}</span>
            </button>
          ))}

          {draft && draft.page === i && (
            <DraftPopover draft={draft} setDraft={setDraft} onSubmit={onSubmitDraft} />
          )}

          <CursorLayer page={i} meId={meId} />
        </Page>
      ))}
    </div>
  );
}

function DraftPopover({ draft, setDraft, onSubmit }) {
  const [busy, setBusy] = useState(false);
  const flipX = draft.x > 0.5;
  const flipY = draft.y > 0.75;
  const submit = async () => {
    if (!draft.text.trim() || busy) return;
    setBusy(true);
    try { await onSubmit(draft); } finally { setBusy(false); }
  };
  return (
    <>
      <span className="pin draft" aria-hidden="true" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}><Icon name="plus" size={14} /></span>
      <div
        className={`draft-pop ${flipX ? 'flip-x' : ''} ${flipY ? 'flip-y' : ''}`}
        style={{ '--x': `${draft.x * 100}%`, '--y': `${draft.y * 100}%` }}
        role="dialog"
        aria-label="New comment"
        onClick={(e) => e.stopPropagation()}
        onMouseMove={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <label htmlFor="draft-text">Comment on this spot</label>
        <textarea
          id="draft-text"
          autoFocus
          rows={3}
          placeholder="What would you change here, and why?"
          value={draft.text}
          maxLength={4000}
          onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setDraft(null);
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
          }}
        />
        <div className="tag-pick" role="group" aria-label="Kind of comment">
          {Object.entries(TAGS).map(([k, label]) => (
            <button key={k} type="button" className={`chip tag-${k} ${draft.tag === k ? 'on' : ''}`} aria-pressed={draft.tag === k}
              onClick={() => setDraft({ ...draft, tag: draft.tag === k ? null : k })}>{label}</button>
          ))}
        </div>
        <div className="row end">
          <span className="hint grow">Ctrl+Enter to post</span>
          <button className="btn quiet sm" onClick={() => setDraft(null)}>Cancel</button>
          <button className="btn primary sm" disabled={!draft.text.trim() || busy} onClick={submit}>{busy ? 'Posting…' : 'Post comment'}</button>
        </div>
      </div>
    </>
  );
}
