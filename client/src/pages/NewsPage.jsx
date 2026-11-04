// AI & tech news as a deck of short cards, one story at a time.
//   Swipe up / down     next / previous story   (wheel, J/K, arrow keys)
//   Swipe left          full story: source, summary, share, more from the site
//   Swipe right         live discussion for that story
// Every gesture has a button and a key, so nothing depends on swiping.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, domainOf, getSocket, throttle, timeAgo } from '../lib.js';
import { useAuth, useToast } from '../app-context.jsx';
import { usePostState } from '../usePostState.js';
import { useCommentActions } from '../useCommentActions.js';
import { CommentTree, ReplyBox, TypingLine } from './PostPage.jsx';
import { Icon, Spinner, VoteButton } from '../components/ui.jsx';
import TopicPicker from '../components/TopicPicker.jsx';

const ROOM_SLUG = 'ai-tech-news';
const DISCUSS = 0, STORY = 1, SOURCE = 2;
const PANELS = ['Discussion', 'Story', 'Full story'];
const AXIS_LOCK = 8;  // px of travel before a drag picks horizontal or vertical
const COMMIT = 0.18;  // share of the card a drag must cover to change cards
const FLICK = 0.45;   // px per ms: a quick flick commits before that
const HINT_KEY = 'peer.news.swiped';
const PICKS_KEY = 'peer.news.picks';     // signed-out readers' topics
const ASKED_KEY = 'peer.news.topics-asked';
const readPicks = () => { try { return JSON.parse(localStorage.getItem(PICKS_KEY) || '[]'); } catch { return []; } };

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const byTime = (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
const readFlag = (k) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const writeFlag = (k) => { try { localStorage.setItem(k, '1'); } catch { /* private mode */ } };
const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export default function NewsPage() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'saved' ? 'saved' : 'latest';
  const category = params.get('topic') || null;
  const [categories, setCategories] = useState([]);
  const [picks, setPicks] = useState(() => (user ? user.news_categories || [] : readPicks()));
  const [picking, setPicking] = useState(false);
  const [savingPicks, setSavingPicks] = useState(false);

  const [room, setRoom] = useState(null);
  const [posts, setPosts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [incoming, setIncoming] = useState([]);
  const [index, setIndex] = useState(0);
  const [panel, setPanel] = useState(STORY);
  const [discussFor, setDiscussFor] = useState(null);
  const [swiped, setSwiped] = useState(() => readFlag(HINT_KEY));
  const loadingMore = useRef(false);

  const requireAuth = useCallback(() => nav(`/login?next=${encodeURIComponent('/news' + window.location.search)}`), [nav]);
  const total = posts.length ? posts.length + 1 : 0; // + the "caught up" card
  const current = posts[index] || null;

  // ---------- data ----------
  // Signed-in readers' picks live on the server; others send theirs along.
  function feedUrl() {
    if (category) return `/news/feed?limit=20&category=${category}`;
    return `/news/feed?limit=20${!user && picks.length ? `&prefer=${picks.join(',')}` : ''}`;
  }
  const load = useCallback(async () => {
    setStatus('loading'); setError(''); setIncoming([]);
    try {
      let list = [], next = null;
      if (view === 'saved') {
        if (!user) { setPosts([]); setStatus('ready'); return; }
        list = (await api('/posts/saved')).posts;
      } else {
        const { room } = await api(`/rooms/${ROOM_SLUG}`);
        setRoom(room);
        const feed = await api(feedUrl());
        list = feed.posts; next = feed.nextCursor;
      }
      // A shared link (?story=id) opens on that story, even an old one.
      const wanted = new URLSearchParams(window.location.search).get('story');
      let at = 0;
      if (wanted) {
        at = list.findIndex((p) => p.id === wanted);
        if (at < 0) {
          try { list = [(await api(`/posts/${wanted}`)).post, ...list]; at = 0; } catch { at = 0; }
        }
      }
      setPosts(list); setCursor(next); setIndex(at); setPanel(STORY); setStatus('ready');
    } catch (err) {
      setError(err.message); setStatus('error');
    }
  }, [view, user?.id, category, picks.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  // Topics: counts for the picker, and this reader's saved picks.
  useEffect(() => {
    let alive = true;
    api('/news/categories').then((d) => {
      if (!alive) return;
      setCategories(d.categories);
      if (d.picks) setPicks(d.picks);
      let asked = false; try { asked = localStorage.getItem(ASKED_KEY) === '1'; } catch { /* private mode */ }
      if (!asked && !(d.picks ?? readPicks()).length) setPicking(true);
    }).catch(() => {});
    return () => { alive = false; };
  }, [user?.id]);

  // Keep the selected topic visible in the scrolling strip.
  useEffect(() => {
    document.querySelector('.topic-strip .chip.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [category, categories.length, status]);

  async function savePicks(next) {
    setSavingPicks(true);
    try {
      if (user) {
        const r = await api('/news/picks', { method: 'PUT', body: { categories: next } });
        setPicks(r.picks); setUser?.({ ...user, news_categories: r.picks });
      } else {
        try { localStorage.setItem(PICKS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
        setPicks(next);
      }
      closePicker();
      if (category) selectTopic(null);
    } catch (err) { toast(err.message); } finally { setSavingPicks(false); }
  }
  function closePicker() {
    setPicking(false);
    try { localStorage.setItem(ASKED_KEY, '1'); } catch { /* private mode */ }
  }
  function selectTopic(id) {
    const next = new URLSearchParams(params);
    next.delete('story');
    if (id) next.set('topic', id); else next.delete('topic');
    setParams(next, { replace: false });
  }

  const loadMore = useCallback(async () => {
    if (!cursor || !room || loadingMore.current) return;
    loadingMore.current = true;
    try {
      const feed = await api(`${feedUrl()}&cursor=${encodeURIComponent(cursor)}`);
      setPosts((ps) => { const seen = new Set(ps.map((p) => p.id)); return [...ps, ...feed.posts.filter((p) => !seen.has(p.id))]; });
      setCursor(feed.nextCursor);
    } catch (err) {
      toast(err.message);
    } finally {
      loadingMore.current = false;
    }
  }, [cursor, room, toast, category, picks.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (index >= posts.length - 3) loadMore(); }, [index, posts.length, loadMore]);

  // Live updates. New stories wait behind a button instead of shoving the
  // card you're reading out of the way.
  useEffect(() => {
    if (!room || view !== 'latest') return;
    const s = getSocket();
    const watch = () => s.emit('room:watch', room.id);
    watch();
    s.on('connect', watch);
    const onCreated = ({ post }) => post.room_id === room.id && setIncoming((q) => (q.some((p) => p.id === post.id) ? q : [post, ...q]));
    const onVoted = ({ postId, upvotes }) => setPosts((ps) => ps.map((p) => (p.id === postId ? { ...p, upvotes } : p)));
    const onCommented = ({ postId }) => setPosts((ps) => ps.map((p) => (p.id === postId ? { ...p, comment_count: p.comment_count + 1 } : p)));
    const onDeleted = ({ postId }) => setPosts((ps) => ps.filter((p) => p.id !== postId));
    s.on('post:created', onCreated); s.on('post:voted', onVoted); s.on('post:commented', onCommented); s.on('post:deleted', onDeleted);
    return () => {
      s.emit('room:unwatch', room.id);
      s.off('connect', watch);
      s.off('post:created', onCreated); s.off('post:voted', onVoted); s.off('post:commented', onCommented); s.off('post:deleted', onDeleted);
    };
  }, [room?.id, view]);

  useEffect(() => { if (total && index > total - 1) setIndex(total - 1); }, [index, total]);

  // Keep the URL on the current story, so copying it shares that card.
  useEffect(() => {
    if (!current) return;
    if (params.get('story') === current.id) return;
    const next = new URLSearchParams(params);
    next.set('story', current.id);
    setParams(next, { replace: true });
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (panel === DISCUSS && current) setDiscussFor(current.id); }, [panel, current?.id]);

  const patch = (id, fields) => setPosts((ps) => ps.map((p) => (p.id === id ? { ...p, ...fields } : p)));

  async function vote(post) {
    if (!user) return requireAuth();
    const want = !post.voted;
    patch(post.id, { voted: want, upvotes: post.upvotes + (want ? 1 : -1) });
    try {
      const r = await api(`/posts/${post.id}/vote`, { method: 'PUT', body: { voted: want } });
      patch(post.id, { voted: r.voted, upvotes: r.upvotes });
    } catch (err) {
      patch(post.id, { voted: post.voted, upvotes: post.upvotes });
      toast(err.message);
    }
  }

  async function toggleSave(post) {
    if (!user) return requireAuth();
    const want = !post.saved;
    patch(post.id, { saved: want });
    try {
      await api(`/posts/${post.id}/save`, { method: 'PUT', body: { saved: want } });
      toast(want ? 'Saved. Find it under Saved.' : 'Removed from Saved.', 'ok');
    } catch (err) {
      patch(post.id, { saved: post.saved });
      toast(err.message);
    }
  }

  const last = Math.max(0, total - 1);
  const go = useCallback((i) => { setIndex(clamp(i, 0, last)); setPanel(STORY); }, [last]);
  // Functional update so fast key repeats and flicks each move one card.
  const step = useCallback((d) => { setIndex((cur) => clamp(cur + d, 0, last)); setPanel(STORY); }, [last]);
  const turn = useCallback((d) => setPanel((p) => clamp(p + d, DISCUSS, SOURCE)), []);

  function showIncoming() {
    setPosts((ps) => { const seen = new Set(ps.map((p) => p.id)); return [...incoming.filter((p) => !seen.has(p.id)), ...ps]; });
    setIncoming([]); setIndex(0); setPanel(STORY);
  }

  const markSwiped = () => { if (!swiped) { setSwiped(true); writeFlag(HINT_KEY); } };

  // ---------- gestures ----------
  const stageRef = useRef(null);
  const drag = useRef(null);
  const live = useRef({});
  live.current = { index, panel, total, onStory: panel === STORY && !!current };

  const setOffset = (axis, px) => stageRef.current?.style.setProperty(axis === 'x' ? '--drag-x' : '--drag-y', `${px}px`);

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('a, button, input, textarea, select, label, img[data-zoom]')) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null, samples: [] };
  }
  function onPointerMove(e) {
    const s = drag.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    const { index: i, panel: p, total: n } = live.current;
    if (!s.axis) {
      if (Math.hypot(dx, dy) < AXIS_LOCK) return;
      s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      // On the side panels a vertical drag is a scroll; let the browser have it.
      if (s.axis === 'y' && p !== STORY) { drag.current = null; return; }
      stageRef.current.classList.add('dragging');
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    }
    const d = s.axis === 'x' ? dx : dy;
    const can = s.axis === 'x' ? (d > 0 ? p > DISCUSS : p < SOURCE) && i < n - 1 : (d > 0 ? i > 0 : i < n - 1);
    setOffset(s.axis, can ? d : d / 4); // rubber-band at the ends
    s.samples.push({ d, t: e.timeStamp });
    if (s.samples.length > 6) s.samples.shift();
  }
  function onPointerEnd(e, cancelled) {
    const s = drag.current;
    drag.current = null;
    if (!s || !s.axis) return;
    const stage = stageRef.current;
    stage.classList.remove('dragging');
    setOffset('x', 0); setOffset('y', 0);
    if (cancelled) return;
    const d = s.axis === 'x' ? e.clientX - s.x : e.clientY - s.y;
    const size = s.axis === 'x' ? stage.clientWidth : stage.clientHeight;
    const first = s.samples[0], last = s.samples[s.samples.length - 1];
    const v = first && last && last.t > first.t ? (last.d - first.d) / (last.t - first.t) : 0;
    const commit = Math.abs(d) > size * COMMIT || (Math.abs(v) > FLICK && Math.sign(v) === Math.sign(d));
    if (!commit) return;
    markSwiped();
    if (s.axis === 'x') turn(d < 0 ? 1 : -1);
    else step(d < 0 ? 1 : -1);
  }

  // Mouse wheel and two-finger trackpad swipes, on the story face only (the
  // side panels scroll normally).
  const wheel = useRef({ x: 0, y: 0, t: 0, lock: 0 });
  function onWheel(e) {
    if (!live.current.onStory && Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const w = wheel.current;
    // Trackpads keep firing momentum events for a second after a flick:
    // stay locked until the stream goes quiet, so one flick moves one card.
    if (e.timeStamp < w.lock) { w.lock = e.timeStamp + 160; return; }
    if (e.timeStamp - w.t > 220) { w.x = 0; w.y = 0; }
    w.t = e.timeStamp;
    w.x += e.deltaX; w.y += e.deltaY;
    if (Math.abs(w.x) > 70 && Math.abs(w.x) > Math.abs(w.y)) {
      turn(w.x > 0 ? 1 : -1);
    } else if (Math.abs(w.y) > 60 && live.current.onStory) {
      step(w.y > 0 ? 1 : -1);
    } else return;
    w.x = 0; w.y = 0; w.lock = e.timeStamp + 400;
  }

  // Keyboard: J/K or Up/Down for stories, Left/Right for panels, S to save.
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      const k = e.key;
      const onStory = live.current.panel === STORY;
      if (k === 'j' || (onStory && (k === 'ArrowDown' || k === 'PageDown'))) step(1);
      else if (k === 'k' || (onStory && (k === 'ArrowUp' || k === 'PageUp'))) step(-1);
      else if (k === 'ArrowRight' || k === 'l') turn(1);
      else if (k === 'ArrowLeft' || k === 'h') turn(-1);
      else if (k === 'Escape') setPanel(STORY);
      else if (k === 's' && current) toggleSave(current);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------- render ----------
  const switchView = (v) => setParams(v === 'saved' ? { view: 'saved' } : {}, { replace: false });

  const head = (
    <div className="reader-head">
      <h1>AI &amp; tech news</h1>
      <div className="seg" role="group" aria-label="Which stories">
        <button type="button" className={view === 'latest' ? 'on' : ''} aria-pressed={view === 'latest'} onClick={() => switchView('latest')}>Latest</button>
        <button type="button" className={view === 'saved' ? 'on' : ''} aria-pressed={view === 'saved'} onClick={() => switchView('saved')}>Saved</button>
      </div>
    </div>
  );
  const labelOf = (id) => categories.find((c) => c.id === id)?.label || id;
  const ordered = [...categories].sort((a, b) => (picks.includes(b.id) - picks.includes(a.id)) || b.count - a.count);
  const topics = view === 'latest' && categories.length > 0 && (
    <div className="topic-strip" role="group" aria-label="Topics">
      <button type="button" className={`chip ${!category ? 'on' : ''}`} aria-pressed={!category} onClick={() => selectTopic(null)}>
        {picks.length ? 'For you' : 'All'}
      </button>
      {ordered.filter((c) => c.count > 0 || picks.includes(c.id)).map((c) => (
        <button key={c.id} type="button" className={`chip ${category === c.id ? 'on' : ''} ${picks.includes(c.id) ? 'fav' : ''}`}
          aria-pressed={category === c.id} onClick={() => selectTopic(category === c.id ? null : c.id)}>
          {c.label}
        </button>
      ))}
      <button type="button" className="link topic-edit" onClick={() => setPicking(true)}>{picks.length ? 'Edit topics' : 'Pick topics'}</button>
    </div>
  );
  const picker = picking && categories.length > 0 && (
    <TopicPicker categories={categories} initial={picks} saving={savingPicks} onSave={savePicks} onClose={closePicker} />
  );

  if (status === 'loading') return <div className="reader">{head}{topics}<div className="center pad"><Spinner /></div>{picker}</div>;
  if (status === 'error') {
    return (
      <div className="reader">{head}{topics}
        <div className="empty-state"><h2>Couldn’t load the news</h2><p className="muted">{error}</p><button className="btn primary" onClick={load}>Try again</button></div>
      </div>
    );
  }
  if (!posts.length) {
    return (
      <div className="reader">{head}{topics}
        <div className="empty-state">
          {view === 'saved' && !user ? (
            <><h2>Sign in to see saved stories</h2><p className="muted">Save a story from its card and it waits here for later.</p><button className="btn primary" onClick={requireAuth}>Sign in</button></>
          ) : view === 'saved' ? (
            <><h2>Nothing saved yet</h2><p className="muted">Tap Save on any story, or press S, to keep it for later.</p><button className="btn primary" onClick={() => switchView('latest')}>Read the latest</button></>
          ) : (
            <><h2>{category ? `No ${labelOf(category)} stories yet` : 'No stories yet'}</h2><p className="muted">The news bot checks more than 40 sources every 30 minutes.</p></>
          )}
        </div>
        {picker}
      </div>
    );
  }

  const onEnd = index === total - 1;
  // Touch: teach the swipes until the first one lands, then get out of the way.
  // Mouse and keyboard: keep the shortcuts visible.
  const hint = coarse
    ? (swiped ? null : 'Swipe up for the next story. Swipe left for the full story, right for the discussion.')
    : 'J and K or the arrow keys move between stories. Left and Right switch panels. S saves.';
  const windowed = [];
  for (let i = Math.max(0, index - 1); i <= Math.min(total - 1, index + 1); i++) windowed.push(i);

  return (
    <div className="reader">
      {head}
      {topics}
      <div className="reader-bar">
        <div className="seg panels" role="group" aria-label="Story view">
          {PANELS.map((label, i) => (
            <button key={label} type="button" className={panel === i ? 'on' : ''} aria-pressed={panel === i} disabled={onEnd} onClick={() => setPanel(i)}>
              {label}{i === DISCUSS && current?.comment_count ? <span className="count"> {current.comment_count}</span> : null}
            </button>
          ))}
        </div>
        <div className="reader-nav">
          <button type="button" className="icon-btn" onClick={() => step(-1)} disabled={index === 0} aria-label="Previous story"><Icon name="chevron-up" size={16} /></button>
          <span className="meta counter" aria-hidden="true">{onEnd ? 'End' : `${index + 1} of ${posts.length}${cursor ? '+' : ''}`}</span>
          <button type="button" className="icon-btn" onClick={() => step(1)} disabled={onEnd} aria-label="Next story"><Icon name="chevron-down" size={16} /></button>
        </div>
      </div>

      <div
        ref={stageRef}
        className="stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => onPointerEnd(e, false)}
        onPointerCancel={(e) => onPointerEnd(e, true)}
        onWheel={onWheel}
      >
        {incoming.length > 0 && (
          <button type="button" className="incoming" onClick={showIncoming}>
            <Icon name="chevron-up" /> {incoming.length} new {incoming.length === 1 ? 'story' : 'stories'}
          </button>
        )}
        {windowed.map((i) => {
          const isCurrent = i === index;
          const off = { '--off': i - index };
          if (i === posts.length) {
            return (
              <section key="end" className="story-card story-end" style={off} aria-hidden={!isCurrent} inert={isCurrent ? undefined : ''}>
                <div className="end-inner">
                  <h2>You’re all caught up</h2>
                  <p className="muted">That’s every story{view === 'saved' ? ' you saved' : ' in the room so far'}. New ones show up here as the bot posts them.</p>
                  <button type="button" className="btn primary" onClick={() => go(0)}>Back to the newest</button>
                </div>
              </section>
            );
          }
          const p = posts[i];
          return (
            <StoryCard
              key={p.id} post={p} style={off} current={isCurrent} panel={isCurrent ? panel : STORY}
              user={user} toast={toast} requireAuth={requireAuth} categoryLabel={p.category ? labelOf(p.category) : null}
              onVote={() => vote(p)} onSave={() => toggleSave(p)} onPanel={setPanel}
              discuss={isCurrent && discussFor === p.id}
              related={relatedFor(posts, i)} onJump={(id) => go(posts.findIndex((x) => x.id === id))}
            />
          );
        })}
      </div>

      {hint && <p className="reader-hint meta">{hint}</p>}
      <p className="sr-only" aria-live="polite">
        {current ? `Story ${index + 1} of ${posts.length}: ${current.title}. ${PANELS[panel]}.` : onEnd ? 'End of stories.' : ''}
      </p>
      {picker}
    </div>
  );
}

// Same site first (follow-ups on one story usually share a domain), then up next.
function relatedFor(posts, i) {
  const p = posts[i];
  const d = domainOf(p.source_url);
  const same = d ? posts.filter((x, j) => j !== i && domainOf(x.source_url) === d).slice(0, 3) : [];
  if (same.length) return { label: `More from ${d}`, items: same };
  return { label: 'Up next', items: posts.slice(i + 1, i + 4) };
}

function StoryCard({ post, style, current, panel, user, toast, requireAuth, categoryLabel, onVote, onSave, onPanel, discuss, related, onJump }) {
  const [coverOk, setCoverOk] = useState(true);
  const domain = domainOf(post.source_url);
  const hide = (i) => !current || panel !== i;
  const panelProps = (i) => ({ 'aria-hidden': hide(i), inert: hide(i) ? '' : undefined });

  async function copyLink() {
    const url = `${window.location.origin}/news?story=${post.id}`;
    try { await navigator.clipboard.writeText(url); toast('Link copied.', 'ok'); } catch { toast('Couldn’t copy. Copy the address bar instead.'); }
  }
  const canShare = typeof navigator !== 'undefined' && !!navigator.share;
  const share = () => navigator.share({ title: post.title, url: `${window.location.origin}/news?story=${post.id}` }).catch(() => {});

  return (
    <section className={`story-card ${current ? 'current' : ''}`} style={style} aria-hidden={!current} inert={current ? undefined : ''}
      aria-roledescription="story" aria-label={post.title}>
      <div className="track" style={{ '--panel': panel, '--dx': current ? 'var(--drag-x)' : '0px' }}>
        {/* Discussion */}
        <div className="panel side" {...panelProps(DISCUSS)}>
          {discuss ? <Discussion post={post} user={user} toast={toast} requireAuth={requireAuth} />
            : <div className="center pad"><Spinner /></div>}
        </div>

        {/* Story face */}
        <article className="panel story" {...panelProps(STORY)}>
          {post.cover_url && coverOk && (
            <img className="story-cover" src={post.cover_url} alt="" draggable={false} referrerPolicy="no-referrer"
              loading={current ? 'eager' : 'lazy'} onError={() => setCoverOk(false)} />
          )}
          <div className={`story-body ${post.cover_url && coverOk ? '' : 'no-cover'}`}>
            <p className="meta story-meta">
              {categoryLabel && <span className="story-cat">{categoryLabel}</span>}
              <span>{post.source_name || domain || 'Peer'} · {timeAgo(post.published_at || post.created_at)}</span>
            </p>
            <h2>{post.title}</h2>
            {post.content && <p className="story-summary">{post.content}</p>}
          </div>
          <div className="story-foot">
            <VoteButton small voted={post.voted} count={post.upvotes} onClick={onVote} />
            <button type="button" className="btn quiet sm" onClick={() => onPanel(DISCUSS)}>
              <Icon name="message" /> {post.comment_count || 'Discuss'}<span className="sr-only">{post.comment_count ? ' comments' : ''}</span>
            </button>
            <button type="button" className={`btn quiet sm save ${post.saved ? 'is-on' : ''}`} aria-pressed={!!post.saved} onClick={onSave}>
              <Icon name={post.saved ? 'bookmark-filled' : 'bookmark'} /> {post.saved ? 'Saved' : 'Save'}
            </button>
            <span className="grow" />
            <button type="button" className="btn sm" onClick={() => onPanel(SOURCE)}>Full story <Icon name="chevron-right" /></button>
          </div>
        </article>

        {/* Full story */}
        <div className="panel side" {...panelProps(SOURCE)}>
          <div className="side-inner">
            <p className="meta">{post.source_name || domain || 'Posted on Peer'} · {timeAgo(post.published_at || post.created_at)}{post.author_is_bot ? ' · via the news bot' : ''}</p>
            <h2>{post.title}</h2>
            {post.content && <p className="measure">{post.content}</p>}
            <div className="row wrap">
              {post.source_url && (
                <a className="btn primary" href={post.source_url} target="_blank" rel="noreferrer noopener">
                  Read on {domain} <Icon name="arrow-up-right" />
                </a>
              )}
              <button type="button" className="btn" onClick={copyLink}><Icon name="link" /> Copy link</button>
              {canShare && <button type="button" className="btn quiet" onClick={share}><Icon name="share" /> Share</button>}
            </div>
            {related.items.length > 0 && (
              <div className="related">
                <h3>{related.label}</h3>
                <ul>
                  {related.items.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => onJump(r.id)}>
                        <span>{r.title}</span>
                        <span className="meta">{domainOf(r.source_url) || 'Peer'} · {timeAgo(r.created_at)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Link className="meta link-quiet" to={`/p/${post.id}`}>Open this story as a full page</Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function Discussion({ post, user, toast, requireAuth }) {
  const { state, dispatch, typing } = usePostState(post.id, user?.id);
  const actions = useCommentActions({ postId: post.id, user, dispatch, toast, requireAuth });
  const sendTyping = useMemo(() => throttle(() => getSocket().emit('typing', { postId: post.id, target: 'post' }), 1500), [post.id]);
  const comments = useMemo(() => Object.values(state.comments).sort(byTime), [state.comments]);

  if (state.status === 'loading') return <div className="center pad"><Spinner /></div>;
  if (state.status === 'error') return <p className="muted pad">Couldn’t load the discussion. {state.error}</p>;

  const count = comments.filter((c) => !c.pending).length;
  const readers = state.presence.filter((u) => u.id !== user?.id).length;
  const typingNames = Object.values(typing).filter((t) => t.userId !== user?.id).map((t) => t.name);
  const all = { ...actions, user, sendTyping, requireAuth };

  return (
    <div className="side-inner">
      <div className="row">
        <h2 className="grow">{count ? `${count} ${count === 1 ? 'comment' : 'comments'}` : 'Start the discussion'}</h2>
        {readers > 0 && <span className="meta">{readers} reading now</span>}
      </div>
      {user
        ? <ReplyBox label="Add a comment" placeholder="What do you make of this?" onSend={(text) => actions.sendComment({ text })} onTyping={sendTyping} />
        : <p className="signin-note"><button type="button" className="link" onClick={requireAuth}>Sign in</button> to join the discussion.</p>}
      {typingNames.length > 0 && <TypingLine names={typingNames} />}
      <CommentTree comments={comments} parentId={null} depth={0} actions={all} />
    </div>
  );
}
