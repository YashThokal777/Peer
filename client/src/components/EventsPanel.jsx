// Live review hours: listed in a room (with a form for hosts) and across all
// rooms on the review page. Times are shown in the viewer's own time zone.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib.js';
import { useAuth, useToast } from '../app-context.jsx';
import { Icon } from './ui.jsx';

const when = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeOnly = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

// datetime-local wants local time without a zone: next Sunday 8pm by default.
function defaultStart() {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  d.setHours(20, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function EventsPanel({ room, showRoom = false, title = 'Live review hours' }) {
  const { user } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  const load = () => api(`/events${room ? `?room_id=${room.id}` : ''}`).then(setData).catch(() => setData({ events: [], can_host: false }));
  useEffect(() => { load(); }, [room?.id, user?.id]);
  // Re-render every 30 s so "starts in" and "Live now" stay true.
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);

  if (!data) return null;
  const events = data.events.map((e) => ({ ...e, live: Date.parse(e.next_start) <= Date.now() && Date.now() < Date.parse(e.next_end) }));
  if (!events.length && !data.can_host) return null;

  async function rsvp(ev) {
    if (!user) return toast('Sign in to join live reviews');
    const want = !ev.going;
    setData((d) => ({ ...d, events: d.events.map((x) => (x.id === ev.id ? { ...x, going: want, going_count: x.going_count + (want ? 1 : -1) } : x)) }));
    try {
      const r = await api(`/events/${ev.id}/rsvp`, { method: 'PUT', body: { going: want } });
      setData((d) => ({ ...d, events: d.events.map((x) => (x.id === ev.id ? { ...x, going: r.going, going_count: r.going_count } : x)) }));
    } catch (err) { toast(err.message); load(); }
  }
  async function cancel(ev) {
    if (!confirm(`Cancel “${ev.title}” for everyone?`)) return;
    try { await api(`/events/${ev.id}`, { method: 'DELETE' }); load(); } catch (err) { toast(err.message); }
  }
  async function create(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/events', { method: 'POST', body: { room_id: room.id, title: form.title, description: form.description, starts_at: new Date(form.start).toISOString(), duration_min: Number(form.duration), weekly: form.weekly } });
      setForm(null);
      toast('Scheduled. Room members were notified.', 'ok');
      load();
    } catch (err) { toast(err.message); } finally { setBusy(false); }
  }

  return (
    <section className="events" aria-labelledby={`events-h-${room?.id || 'all'}`}>
      <div className="row">
        <h2 id={`events-h-${room?.id || 'all'}`} className="grow events-h"><Icon name="calendar" /> {title}</h2>
        {data.can_host && !form && (
          <button type="button" className="btn sm" onClick={() => setForm({ title: 'Weekly resume roast', description: '', start: defaultStart(), duration: 60, weekly: true })}>Schedule one</button>
        )}
      </div>

      {form && (
        <form className="surface event-form" onSubmit={create}>
          <label className="field"><span>Name</span><input value={form.title} maxLength={80} required minLength={3} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
          <div className="event-form-row">
            <label className="field"><span>Starts</span><input type="datetime-local" value={form.start} required onChange={(e) => setForm({ ...form, start: e.target.value })} /></label>
            <label className="field"><span>Length</span>
              <select value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })}>
                <option value={30}>30 minutes</option><option value={60}>1 hour</option><option value={90}>1.5 hours</option><option value={120}>2 hours</option>
              </select>
            </label>
          </div>
          <label className="field"><span>What happens <span className="muted">(optional)</span></span>
            <textarea rows={2} maxLength={500} value={form.description} placeholder="Post your resume in the room before we start. We’ll go through as many as we can, live."
              onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <label className="check"><input type="checkbox" checked={form.weekly} onChange={(e) => setForm({ ...form, weekly: e.target.checked })} /> Repeat every week</label>
          <div className="row end">
            <button type="button" className="btn quiet sm" onClick={() => setForm(null)}>Cancel</button>
            <button className="btn primary sm" disabled={busy}>{busy ? 'Scheduling…' : 'Schedule'}</button>
          </div>
        </form>
      )}

      {events.length === 0 && !form && <p className="meta">Nothing scheduled. Pick a weekly time and people will plan around it.</p>}
      <ul className="event-list">
        {events.map((ev) => (
          <li key={ev.id} className={ev.live ? 'live' : undefined}>
            <div className="grow">
              <div className="event-when">
                {ev.live ? <span className="live-dot">Live now</span> : <span>{when(ev.next_start)}</span>}
                <span className="meta">{ev.live ? `until ${timeOnly(ev.next_end)}` : `${ev.duration_min} min`}{ev.weekly ? ' · every week' : ''}</span>
              </div>
              <b>{ev.title}</b>
              {ev.description && <p className="meta">{ev.description}</p>}
              <span className="meta">
                Hosted by {ev.host_name || 'someone'}{showRoom && <> in <Link to={`/r/${ev.room_slug}`}>{ev.room_name}</Link></>} · {ev.going_count} going
              </span>
            </div>
            <div className="event-actions">
              {ev.live && showRoom && <Link className="btn primary sm" to={`/r/${ev.room_slug}`}>Join</Link>}
              <button type="button" className={`btn sm ${ev.going ? 'quiet' : ''}`} aria-pressed={ev.going} onClick={() => rsvp(ev)}>
                {ev.going ? <><Icon name="check" size={12} /> Going</> : 'I’ll be there'}
              </button>
              {user?.id === ev.host_id && <button type="button" className="link meta" onClick={() => cancel(ev)}>Cancel event</button>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
