import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, domainOf, getSocket, timeAgo } from '../lib.js';
import { useAuth, useToast } from '../app-context.jsx';
import { ASSET_LABEL, Avatar, Icon, LevelBadge, Spinner, UserLink, VoteButton } from '../components/ui.jsx';
import EventsPanel from '../components/EventsPanel.jsx';
import Redactor from '../components/Redactor.jsx';
import { ROAST } from '../review.js';

export default function RoomPage() {
  const { slug } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [room, setRoom] = useState(null);
  const [members, setMembers] = useState([]);
  const [topReviewers, setTopReviewers] = useState([]);
  const [posts, setPosts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [freshIds, setFreshIds] = useState(() => new Set());
  const sentinel = useRef(null);

  const loadRoom = useCallback(async () => {
    setError('');
    try {
      const { room } = await api(`/rooms/${slug}`);
      setRoom(room);
      const [feed, mem, top] = await Promise.all([api(`/rooms/${room.id}/posts`), api(`/rooms/${room.id}/members`), api(`/rooms/${room.id}/top-reviewers`)]);
      setTopReviewers(top.reviewers);
      setPosts(feed.posts);
      setCursor(feed.nextCursor);
      setMembers(mem.members);
    } catch (err) {
      setError(err.message);
    }
  }, [slug, user?.id]);

  useEffect(() => { setRoom(null); setPosts([]); loadRoom(); }, [loadRoom]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore || !room) return;
    setLoadingMore(true);
    try {
      const feed = await api(`/rooms/${room.id}/posts?cursor=${encodeURIComponent(cursor)}`);
      setPosts((ps) => {
        const seen = new Set(ps.map((p) => p.id));
        return [...ps, ...feed.posts.filter((p) => !seen.has(p.id))];
      });
      setCursor(feed.nextCursor);
    } catch (err) {
      toast(err.message);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore, room, toast]);

  // Infinite scroll.
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && loadMore(), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  // Live feed.
  useEffect(() => {
    if (!room) return;
    const s = getSocket();
    const watch = () => s.emit('room:watch', room.id);
    watch();
    s.on('connect', watch);
    const onCreated = ({ post }) => {
      if (post.room_id !== room.id) return;
      setPosts((ps) => (ps.some((p) => p.id === post.id) ? ps : [post, ...ps]));
      setFreshIds((f) => new Set(f).add(post.id));
    };
    const onVoted = ({ postId, upvotes }) => setPosts((ps) => ps.map((p) => (p.id === postId ? { ...p, upvotes } : p)));
    const onCommented = ({ postId }) => setPosts((ps) => ps.map((p) => (p.id === postId ? { ...p, comment_count: p.comment_count + 1 } : p)));
    const onDeleted = ({ postId }) => setPosts((ps) => ps.filter((p) => p.id !== postId));
    const onJoined = ({ user: u }) => setMembers((ms) => (ms.some((m) => m.id === u.id) ? ms : [...ms, u]));
    const onLeft = ({ userId }) => setMembers((ms) => ms.filter((m) => m.id !== userId));
    s.on('post:created', onCreated); s.on('post:voted', onVoted); s.on('post:commented', onCommented);
    s.on('post:deleted', onDeleted); s.on('member:joined', onJoined); s.on('member:left', onLeft);
    return () => {
      s.emit('room:unwatch', room.id);
      s.off('connect', watch);
      s.off('post:created', onCreated); s.off('post:voted', onVoted); s.off('post:commented', onCommented);
      s.off('post:deleted', onDeleted); s.off('member:joined', onJoined); s.off('member:left', onLeft);
    };
  }, [room?.id]);

  async function vote(post) {
    if (!user) return nav('/login');
    const want = !post.voted;
    const patch = (p, v, n) => setPosts((ps) => ps.map((x) => (x.id === p.id ? { ...x, voted: v, upvotes: n } : x)));
    patch(post, want, post.upvotes + (want ? 1 : -1)); // optimistic
    try {
      const r = await api(`/posts/${post.id}/vote`, { method: 'PUT', body: { voted: want } });
      patch(post, r.voted, r.upvotes);
    } catch (err) {
      patch(post, post.voted, post.upvotes);
      toast(err.message);
    }
  }

  async function toggleJoin() {
    if (!user) return nav('/login');
    try {
      const { room: r } = await api(`/rooms/${room.id}/join`, { method: room.is_member ? 'DELETE' : 'POST' });
      setRoom(r);
      const mem = await api(`/rooms/${room.id}/members`);
      setMembers(mem.members);
    } catch (err) {
      toast(err.message);
    }
  }

  if (error) return <div className="empty-state"><h2>Couldn’t load this room</h2><p className="muted">{error}</p><button className="btn primary" onClick={loadRoom}>Try again</button></div>;
  if (!room) return <div className="center pad"><Spinner /></div>;

  return (
    <div className="room-layout">
      <section>
        <div className="room-head">
          <div>
            <Link to="/rooms" className="crumb"><Icon name="arrow-left" /> Rooms</Link>
            <h1>{room.name}</h1>
            {room.description && <p className="measure">{room.description}</p>}
          </div>
          <div className="row">
            {room.slug === 'ai-tech-news' && <Link className="btn" to="/news">Read as cards</Link>}
            <button className={`btn ${room.is_member ? 'quiet' : ''}`} onClick={toggleJoin}>{room.is_member ? 'Leave room' : 'Join room'}</button>
          </div>
        </div>

        <EventsPanel room={room} />

        {user ? <Composer room={room} onCreated={(p) => setPosts((ps) => (ps.some((x) => x.id === p.id) ? ps : [p, ...ps]))} />
          : <p className="signin-note"><Link to={`/login?next=/r/${room.slug}`}>Sign in</Link> to post, comment and leave feedback.</p>}

        <div className="feed">
          {posts.length === 0 && <p className="muted pad center">Nothing here yet. The first post sets the tone.</p>}
          {posts.map((p) => (
            <PostCard key={p.id} post={p} fresh={freshIds.has(p.id)} onVote={() => vote(p)} canVote={!!user} />
          ))}
          <div ref={sentinel} />
          {loadingMore && <div className="center pad"><Spinner /></div>}
          {!cursor && posts.length > 5 && <p className="meta center pad">That’s every post in this room.</p>}
        </div>
      </section>

      <aside className="members">
        {topReviewers.length > 0 && (
          <div className="top-reviewers">
            <h2>Top reviewers</h2>
            <ol>
              {topReviewers.map((u) => (
                <li key={u.id}>
                  <Avatar user={u} size={22} /> <UserLink id={u.id} name={u.name} className="grow" />
                  <span className="meta" title="Karma">{u.reputation}</span>
                  <LevelBadge reputation={u.reputation} />
                </li>
              ))}
            </ol>
          </div>
        )}
        <h2>{members.length} {members.length === 1 ? 'member' : 'members'}</h2>
        <ul>
          {members.map((m) => (
            <li key={m.id}><Avatar user={m} size={22} /> {m.is_bot ? m.name : <UserLink id={m.id} name={m.name} />}{m.is_bot && <span className="meta">(bot)</span>}</li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

function PostCard({ post, onVote, canVote, fresh }) {
  const isFeedback = post.type === 'feedback_request';
  const isImage = post.image_url && post.asset_mime?.startsWith('image/');
  return (
    <article className={`post-row ${fresh ? 'fresh' : ''}`}>
      <VoteButton voted={post.voted} count={post.upvotes} onClick={onVote} disabled={!canVote} />
      <div className="post-body">
        <div className="byline">
          {isFeedback && <><span className="tag">{ASSET_LABEL[post.asset_type]} review</span>
            {post.version > 1 && <span className="chip">v{post.version}</span>}
            {post.roast_level && <span className="chip">{ROAST[post.roast_level]?.label}</span>}<span>·</span></>}
          <Avatar user={{ id: post.author_id, name: post.author_name }} size={18} />
          {post.author_is_bot ? <b>{post.author_name}</b> : <UserLink id={post.author_id} name={post.author_name || 'Deleted user'} />}
          {post.author_is_bot && <span>(bot)</span>}
          <span>· {timeAgo(post.created_at)}</span>
        </div>
        <Link to={`/p/${post.id}`} className="post-link">
          {post.title && <h2 className="h3-size">{post.title}</h2>}
          {post.content && <p className="clamp3">{post.content}</p>}
        </Link>
        {isFeedback && (
          <Link to={`/p/${post.id}`} className="asset-thumb">
            {isImage ? <img src={post.image_url} alt="" loading="lazy" /> : <div className="pdf-thumb">PDF</div>}
            <span>{post.pin_count ? `${post.pin_count} ${post.pin_count === 1 ? 'pin' : 'pins'} so far. Open it to add yours` : 'No pins yet. Open it and leave the first one'}</span>
          </Link>
        )}
        <div className="post-foot">
          <Link to={`/p/${post.id}`}>{post.comment_count} {post.comment_count === 1 ? 'comment' : 'comments'}</Link>
          {post.source_url && <a href={post.source_url} target="_blank" rel="noreferrer noopener">{domainOf(post.source_url)} <Icon name="arrow-up-right" size={12} /></a>}
        </div>
      </div>
    </article>
  );
}

function Composer({ room, onCreated }) {
  const toast = useToast();
  const [mode, setMode] = useState(room.topic === 'feedback' ? 'feedback_request' : 'discussion');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [assetType, setAssetType] = useState(room.slug.includes('deck') ? 'pitch_deck' : 'resume');
  const [file, setFile] = useState(null);
  const [roast, setRoast] = useState('honest');
  const [targetRole, setTargetRole] = useState('');
  const [jd, setJd] = useState('');
  const [redacting, setRedacting] = useState(false);
  const [redacted, setRedacted] = useState(0);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const fileRef = useRef(null);

  const reset = () => {
    setTitle(''); setContent(''); setSourceUrl(''); setFile(null); setTargetRole(''); setJd(''); setRedacted(0); setRedacting(false);
    if (fileRef.current) fileRef.current.value = '';
    setOpen(false);
  };
  const pickFile = (f) => { setFile(f); setRedacted(0); setRedacting(false); };

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (mode === 'feedback_request' && !file) return toast('Choose a PDF or image first');
    if (file && file.size > 10 * 1024 * 1024) return toast('File is larger than 10 MB');
    setBusy(true);
    try {
      let res;
      if (mode === 'feedback_request') {
        const fd = new FormData();
        fd.append('room_id', room.id); fd.append('type', mode); fd.append('asset_type', assetType);
        fd.append('title', title); fd.append('content', content); fd.append('file', file);
        fd.append('roast_level', roast); fd.append('target_role', targetRole); fd.append('job_description', jd);
        res = await api('/posts', { method: 'POST', form: fd });
      } else {
        res = await api('/posts', { method: 'POST', body: { room_id: room.id, type: mode, title, content, source_url: sourceUrl || undefined } });
      }
      onCreated(res.post);
      reset();
      toast('Posted', 'ok');
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return <button className="surface composer-collapsed" onClick={() => setOpen(true)}>Start a discussion or ask for feedback…</button>;
  }

  return (
    <form className="surface composer" onSubmit={submit}>
      <div className="seg" role="group" aria-label="Post type">
        <button type="button" aria-pressed={mode === 'discussion'} className={mode === 'discussion' ? 'on' : ''} onClick={() => setMode('discussion')}>Discussion</button>
        <button type="button" aria-pressed={mode === 'feedback_request'} className={mode === 'feedback_request' ? 'on' : ''} onClick={() => setMode('feedback_request')}>Request feedback</button>
      </div>
      <label className="field"><span>{mode === 'discussion' ? 'Title' : 'What should reviewers focus on?'}</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus />
        {mode === 'feedback_request' && <small>For example: new grad SWE resume, applying to startups</small>}
      </label>
      <label className="field"><span>{mode === 'discussion' ? 'Post' : 'Context'} <span className="muted">(optional)</span></span>
        <textarea rows={3} value={content} onChange={(e) => setContent(e.target.value)} maxLength={10000} />
      </label>
      {mode === 'discussion' ? (
        <label className="field"><span>Link <span className="muted">(optional)</span></span>
          <input type="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
        </label>
      ) : (
        <div className="field"><span>File to review</span>
          <div className="row">
            <select value={assetType} onChange={(e) => setAssetType(e.target.value)} aria-label="Type of document">
              <option value="resume">Resume</option>
              <option value="pitch_deck">Pitch deck (PDF)</option>
            </select>
            <label className="file-pick">
              <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => pickFile(e.target.files?.[0] || null)} />
              {file ? file.name : 'Choose a PDF or image (max 10 MB)'}
            </label>
          </div>
          {file && !redacting && (
            <div className="row">
              {redacted
                ? <span className="state-ok">{redacted} {redacted === 1 ? 'area' : 'areas'} hidden</span>
                : <span className="hint">Posting publicly? Hide your name, email and phone first.</span>}
              <button type="button" className="btn sm" onClick={() => setRedacting(true)}>{redacted ? 'Change hidden areas' : 'Hide personal details'}</button>
            </div>
          )}
          {file && redacting && (
            <Redactor file={file} onCancel={() => setRedacting(false)}
              onDone={(f, n) => { setFile(f); setRedacted(n); setRedacting(false); }} />
          )}
        </div>
      )}
      {mode === 'feedback_request' && (
        <>
          <div className="field"><span id="roast-label">How should reviewers roast it?</span>
            <div className="seg" role="group" aria-labelledby="roast-label">
              {Object.entries(ROAST).map(([k, r]) => (
                <button key={k} type="button" className={roast === k ? 'on' : ''} aria-pressed={roast === k} onClick={() => setRoast(k)}>{r.label}</button>
              ))}
            </div>
            <small>{ROAST[roast].hint}</small>
          </div>
          <label className="field"><span>Role you're applying for <span className="muted">(optional)</span></span>
            <input value={targetRole} onChange={(e) => setTargetRole(e.target.value)} maxLength={120} placeholder="Backend engineer, early-stage startup" />
          </label>
          <details className="field jd">
            <summary>Add a job description <span className="muted">(optional)</span></summary>
            <textarea rows={5} value={jd} onChange={(e) => setJd(e.target.value)} maxLength={8000} aria-label="Job description"
              placeholder="Paste the job post. Reviewers see it, and Peer checks which of its keywords your resume is missing." />
          </details>
        </>
      )}
      <div className="row end">
        <button type="button" className="btn quiet" onClick={reset}>Cancel</button>
        <button className="btn primary" disabled={busy || redacting}>{busy ? 'Posting…' : mode === 'discussion' ? 'Post' : 'Ask for feedback'}</button>
      </div>
    </form>
  );
}
