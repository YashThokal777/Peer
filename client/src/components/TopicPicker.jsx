// Pick up to three favourite news categories. Signed-in readers' picks are
// saved to their account; everyone else's stay in this browser.
import { useEffect, useRef, useState } from 'react';

export const MAX_PICKS = 3;

export default function TopicPicker({ categories, initial, onSave, onClose, saving }) {
  const [picks, setPicks] = useState(initial || []);
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const esc = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const toggle = (id) => setPicks((ps) => (ps.includes(id) ? ps.filter((p) => p !== id) : ps.length < MAX_PICKS ? [...ps, id] : ps));
  const full = picks.length >= MAX_PICKS;

  return (
    <div className="sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="surface topic-picker" role="dialog" aria-modal="true" aria-labelledby="topics-h" ref={ref}>
        <h2 id="topics-h">Pick your topics</h2>
        <p className="muted">Choose up to three. Your feed leads with them and still shows the biggest stories from everything else.</p>
        <div className="topic-grid" role="group" aria-label="Topics">
          {categories.map((c) => {
            const on = picks.includes(c.id);
            return (
              <button key={c.id} type="button" className={`topic ${on ? 'on' : ''}`} aria-pressed={on} disabled={!on && full} onClick={() => toggle(c.id)}>
                <span>{c.label}</span>
                <span className="meta">{c.count} {c.count === 1 ? 'story' : 'stories'}</span>
              </button>
            );
          })}
        </div>
        <div className="row end">
          <span className="meta grow">{picks.length} of {MAX_PICKS} picked</span>
          <button type="button" className="btn quiet" onClick={onClose}>Not now</button>
          <button type="button" className="btn primary" disabled={saving} onClick={() => onSave(picks)}>{saving ? 'Saving…' : 'Save topics'}</button>
        </div>
      </div>
    </div>
  );
}
