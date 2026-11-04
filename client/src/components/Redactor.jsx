// Hide personal details before posting. Suggests boxes over contact details
// and the name; the poster drags to add more and clicks a box to remove it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { applyRedaction, prepareRedaction } from '../review.js';
import { Spinner } from './ui.jsx';

const clamp01 = (n) => Math.min(1, Math.max(0, n));

export default function Redactor({ file, onDone, onCancel }) {
  const [prep, setPrep] = useState(null);
  const [boxes, setBoxes] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1000);

  useEffect(() => {
    let alive = true;
    prepareRedaction(file)
      .then((p) => { if (alive) { setPrep(p); setBoxes(p.boxes); } })
      .catch((e) => { console.error(e); if (alive) setError('This file could not be opened for redaction.'); });
    return () => { alive = false; };
  }, [file]);

  const images = useMemo(() => prep?.pages.map((c) => c.toDataURL('image/jpeg', 0.85)) ?? [], [prep]);

  async function apply() {
    setBusy(true);
    try { onDone(await applyRedaction(prep, boxes, file), boxes.length); } catch (e) { console.error(e); setError('Redaction failed. Try again.'); setBusy(false); }
  }

  if (error) return <div className="redactor"><p className="viewer-error" role="alert">{error}</p><button type="button" className="btn" onClick={onCancel}>Back</button></div>;
  if (!prep) return <div className="redactor center pad"><Spinner /> Reading your file…</div>;

  const found = prep.boxes.length;
  return (
    <div className="redactor">
      <p className="measure">
        {found
          ? `We marked ${found} ${found === 1 ? 'area' : 'areas'} that look like your name or contact details.`
          : 'Nothing was detected automatically.'}{' '}
        Drag across anything else you want hidden, and click a box to un-hide it.
        {prep.kind === 'pdf' && ' The posted file becomes images of each page, so the hidden text is really gone.'}
      </p>
      <div className="redact-pages">
        {images.map((src, i) => (
          <RedactPage key={i} index={i} src={src} ratio={prep.pages[i].height / prep.pages[i].width}
            boxes={boxes.filter((b) => b.page === i)}
            onAdd={(b) => setBoxes((bs) => [...bs, { ...b, page: i, id: nextId.current++ }])}
            onRemove={(id) => setBoxes((bs) => bs.filter((b) => b.id !== id))} />
        ))}
      </div>
      <div className="row end">
        <button type="button" className="btn quiet" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy || !boxes.length} onClick={apply}>
          {busy ? 'Hiding…' : `Hide ${boxes.length} ${boxes.length === 1 ? 'area' : 'areas'}`}
        </button>
      </div>
    </div>
  );
}

function RedactPage({ index, src, ratio, boxes, onAdd, onRemove }) {
  const [draft, setDraft] = useState(null);
  const start = useRef(null);
  const pos = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  };
  return (
    <div
      className="redact-page"
      style={{ aspectRatio: `1 / ${ratio}` }}
      onPointerDown={(e) => {
        if (e.target.closest('button')) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        start.current = pos(e);
        setDraft({ ...start.current, w: 0, h: 0 });
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const p = pos(e), s = start.current;
        setDraft({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
      }}
      onPointerUp={() => {
        if (draft && draft.w > 0.01 && draft.h > 0.005) onAdd(draft);
        start.current = null; setDraft(null);
      }}
      aria-label={`Page ${index + 1}`}
    >
      <img src={src} alt="" draggable={false} />
      {boxes.map((b) => (
        <button key={b.id} type="button" className="redact-box" aria-label="Un-hide this area"
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
          onClick={() => onRemove(b.id)} />
      ))}
      {draft && <span className="redact-box draft" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }} />}
    </div>
  );
}
