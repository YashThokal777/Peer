// Bell in the top bar: new pins on your posts, fixes, new versions,
// and "ready for another look" pings. Live over the user's socket room.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, getSocket, timeAgo } from '../lib.js';
import { Icon } from './ui.jsx';


export default function Notifications() {
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    let alive = true;
    api('/notifications').then((d) => { if (alive) { setItems(d.notifications); setUnread(d.unread); } }).catch(() => {});
    const socket = getSocket();
    const on = (n) => { setItems((xs) => [n, ...xs.filter((x) => x.id !== n.id)].slice(0, 30)); setUnread((u) => u + 1); };
    socket.on('notification', on);
    return () => { alive = false; socket.off('notification', on); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread) { setUnread(0); api('/notifications/read', { method: 'POST' }).catch(() => {}); }
  }

  return (
    <div className="notif" ref={ref}>
      <button type="button" className="icon-btn" aria-expanded={open} aria-haspopup="true"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} onClick={toggle}>
        <Icon name="bell" size={16} />
        {unread > 0 && <span className="notif-dot" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-pop" role="dialog" aria-label="Notifications">
          {items.length === 0 ? (
            <p className="muted pad center">Nothing yet. You’ll hear here when people review your posts.</p>
          ) : (
            <ul>
              {items.map((n) => (
                <li key={n.id} className={n.read_at ? undefined : 'unread'}>
                  <Link to={n.link || (n.post_id ? `/p/${n.post_id}` : '/')} onClick={() => setOpen(false)}>
                    <span>{n.body}</span>
                    <span className="meta">{timeAgo(n.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
