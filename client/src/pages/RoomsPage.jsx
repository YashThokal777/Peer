import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, timeAgo } from '../lib.js';
import { useAuth, useToast } from '../app-context.jsx';
import { Spinner } from '../components/ui.jsx';

export default function RoomsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [rooms, setRooms] = useState(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', description: '' });
  const [busy, setBusy] = useState(false);

  const load = () => {
    setError('');
    api('/rooms').then((d) => setRooms(d.rooms)).catch((e) => setError(e.message));
  };
  useEffect(load, [user?.id]);

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { room } = await api('/rooms', { method: 'POST', body: form });
      nav(`/r/${room.slug}`);
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleJoin(room) {
    if (!user) return nav('/login');
    const prev = rooms;
    setRooms((rs) => rs.map((r) => r.id === room.id ? { ...r, is_member: !r.is_member, member_count: r.member_count + (r.is_member ? -1 : 1) } : r));
    try {
      await api(`/rooms/${room.id}/join`, { method: room.is_member ? 'DELETE' : 'POST' });
    } catch (err) {
      setRooms(prev);
      toast(err.message);
    }
  }

  const mine = rooms?.filter((r) => r.is_member) ?? [];
  const others = rooms?.filter((r) => !r.is_member) ?? [];

  const Row = ({ room }) => (
    <div className="room-row">
      <Link to={`/r/${room.slug}`}>
        <h3>{room.name}</h3>
        {room.description && <p className="clamp2">{room.description}</p>}
        <span className="meta">
          {room.member_count} {room.member_count === 1 ? 'member' : 'members'} · {room.post_count} {room.post_count === 1 ? 'post' : 'posts'}
          {room.last_activity_at && <> · last post {timeAgo(room.last_activity_at)}</>}
        </span>
      </Link>
      {!room.is_member && <button className="btn sm" onClick={() => toggleJoin(room)}>Join</button>}
    </div>
  );

  return (
    <div className="page-narrow">
      <div className="page-head">
        <div>
          <h1>Rooms</h1>
          <p className="measure">Discuss tech and startup news, or post your resume or deck and get comments pinned to the exact line.</p>
        </div>
        {user && !creating && <button className="btn primary" onClick={() => setCreating(true)}>Create a room</button>}
      </div>

      {creating && (
        <form className="surface create-room" onSubmit={create}>
          <label className="field span2"><span>Room name</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={60} autoFocus />
            <small>For example: Roast my landing page</small>
          </label>
          <label className="field span2"><span>What is this room for? <span className="muted">(optional)</span></span>
            <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={500} />
          </label>
          <div className="span2 row end">
            <button type="button" className="btn quiet" onClick={() => setCreating(false)}>Cancel</button>
            <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create room'}</button>
          </div>
        </form>
      )}

      {error && <div className="error-line">{error} <button className="btn sm" onClick={load}>Try again</button></div>}
      {!rooms && !error && <div className="center pad"><Spinner /></div>}

      {mine.length > 0 && (
        <section className="list-section">
          <h2>Your rooms</h2>
          <div className="list">{mine.map((r) => <Row key={r.id} room={r} />)}</div>
        </section>
      )}
      {others.length > 0 && (
        <section className="list-section">
          <h2>{mine.length ? 'More rooms' : 'All rooms'}</h2>
          <div className="list">{others.map((r) => <Row key={r.id} room={r} />)}</div>
        </section>
      )}
    </div>
  );
}
