// All state for one post page: initial load, real-time sync, optimistic
// writes, and reconciliation. Everything is keyed by id so a REST response
// and the matching socket broadcast can arrive in any order, any number of
// times, and the UI still converges to the same state.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, getSocket } from './lib.js';
import { cursorStore } from './cursors.js';

const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));

function reducer(s, a) {
  switch (a.type) {
    case 'loaded': {
      const comments = byId(a.comments);
      const pins = byId(a.pins);
      // Keep in-flight optimistic items across a refetch.
      for (const c of Object.values(s.comments)) if (c.pending) comments[c.id] = c;
      for (const p of Object.values(s.pins)) if (p.pending) pins[p.id] = p;
      return { ...s, status: 'ready', error: null, post: a.post, room: a.room, pins, comments, versions: a.versions || [], scores: a.scores || null, outcomes: a.outcomes || [] };
    }
    case 'error':
      return s.post ? s : { ...s, status: 'error', error: a.error };
    case 'deleted':
      return { ...s, status: 'deleted' };
    case 'pendingPin':
      return { ...s, pins: { ...s.pins, [a.pin.id]: a.pin }, comments: { ...s.comments, [a.comment.id]: a.comment } };
    case 'pendingPinFailed': {
      const pins = { ...s.pins }; const comments = { ...s.comments };
      delete pins[`tmp-${a.nonce}`]; delete comments[`tmp-${a.nonce}`];
      return { ...s, pins, comments };
    }
    case 'pin': {
      const pins = { ...s.pins, [a.pin.id]: { ...s.pins[a.pin.id], ...a.pin, pending: false } };
      const comments = { ...s.comments };
      if (a.nonce) { delete pins[`tmp-${a.nonce}`]; delete comments[`tmp-${a.nonce}`]; }
      if (a.comment) comments[a.comment.id] = { ...a.comment, ...(s.comments[a.comment.id] && { voted: s.comments[a.comment.id].voted }) };
      return { ...s, pins, comments };
    }
    case 'pending':
      return { ...s, comments: { ...s.comments, [a.comment.id]: a.comment } };
    case 'pendingFailed': {
      const c = s.comments[`tmp-${a.nonce}`];
      return c ? { ...s, comments: { ...s.comments, [c.id]: { ...c, failed: true } } } : s;
    }
    case 'discardPending': {
      const comments = { ...s.comments }; delete comments[`tmp-${a.nonce}`];
      return { ...s, comments };
    }
    case 'comment': {
      const comments = { ...s.comments };
      if (a.nonce) delete comments[`tmp-${a.nonce}`];
      const prev = comments[a.comment.id];
      comments[a.comment.id] = prev ? { ...a.comment, voted: prev.voted, upvotes: prev.upvotes } : a.comment;
      return { ...s, comments };
    }
    case 'commentVoted': {
      const c = s.comments[a.commentId];
      if (!c) return s;
      return { ...s, comments: { ...s.comments, [c.id]: { ...c, upvotes: a.upvotes, ...(a.voted !== undefined && { voted: a.voted }) } } };
    }
    case 'commentDeleted': {
      const comments = { ...s.comments }; const pins = { ...s.pins };
      if (a.pinId) {
        delete pins[a.pinId];
        for (const c of Object.values(comments)) if (c.pin_id === a.pinId) delete comments[c.id];
      } else {
        // Remove the comment and every descendant.
        const doomed = new Set([a.commentId]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const c of Object.values(comments)) if (c.parent_comment_id && doomed.has(c.parent_comment_id) && !doomed.has(c.id)) { doomed.add(c.id); grew = true; }
        }
        for (const id of doomed) delete comments[id];
      }
      return { ...s, comments, pins };
    }
    case 'pinUpdated':
      return s.pins[a.pin.id] ? { ...s, pins: { ...s.pins, [a.pin.id]: { ...s.pins[a.pin.id], ...a.pin } } } : s;
    case 'postVoted':
      return s.post ? { ...s, post: { ...s.post, upvotes: a.upvotes, ...(a.voted !== undefined && { voted: a.voted }) } } : s;
    case 'presence':
      return { ...s, presence: a.users };
    case 'postUpdated':
      // Keep this viewer's own flags; the broadcast copy was built for the author.
      return s.post ? { ...s, post: { ...s.post, ...a.post, voted: s.post.voted, saved: s.post.saved } } : s;
    case 'outcomes':
      return { ...s, outcomes: a.outcomes };
    case 'scored':
      return { ...s, scores: { ...(s.scores || {}), count: a.count, avg: a.avg, ...(a.mine && { mine: a.mine }) } };
    default:
      return s;
  }
}

const initial = { status: 'loading', error: null, post: null, room: null, pins: {}, comments: {}, presence: [], versions: [], scores: null, outcomes: [] };

export function usePostState(postId, userId) {
  const [state, dispatch] = useReducer(reducer, initial);
  const [typing, setTyping] = useState({});
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const d = await api(`/posts/${postId}`);
      if (seq === loadSeq.current) dispatch({ type: 'loaded', ...d });
    } catch (err) {
      if (seq !== loadSeq.current) return;
      if (err.status === 404) dispatch({ type: 'deleted' });
      else dispatch({ type: 'error', error: err.message });
    }
  }, [postId, userId]);

  useEffect(() => {
    const s = getSocket();
    // On every (re)connect: rejoin the post channel, and refetch unless
    // Socket.io's connection-state recovery already replayed missed events.
    const sync = () => {
      s.emit('post:join', postId);
      if (!s.recovered) load();
    };
    if (s.connected) sync(); else load();

    const h = {
      connect: sync,
      'pin:created': ({ pin, comment, nonce }) => pin.post_id === postId && dispatch({ type: 'pin', pin, comment, nonce }),
      'pin:updated': ({ pin }) => pin.post_id === postId && dispatch({ type: 'pinUpdated', pin }),
      'comment:created': ({ comment, nonce }) => comment.post_id === postId && dispatch({ type: 'comment', comment, nonce }),
      'comment:voted': (m) => dispatch({ type: 'commentVoted', ...m, voted: undefined }),
      'comment:deleted': (m) => dispatch({ type: 'commentDeleted', ...m }),
      'post:voted': (m) => m.postId === postId && dispatch({ type: 'postVoted', upvotes: m.upvotes }),
      'post:deleted': (m) => m.postId === postId && dispatch({ type: 'deleted' }),
      'post:updated': (m) => m.post?.id === postId && dispatch({ type: 'postUpdated', post: m.post }),
      'post:scored': (m) => m.postId === postId && dispatch({ type: 'scored', count: m.count, avg: m.avg }),
      'post:outcomes': (m) => m.postId === postId && dispatch({ type: 'outcomes', outcomes: m.outcomes }),
      presence: (m) => m.postId === postId && dispatch({ type: 'presence', users: m.users }),
      cursor: (m) => cursorStore.set(m),
      'cursor:gone': ({ userId: id }) => cursorStore.remove(id),
      typing: (m) => setTyping((t) => ({ ...t, [m.userId]: { ...m, t: Date.now() } })),
    };
    for (const [ev, fn] of Object.entries(h)) s.on(ev, fn);

    // Drop stale cursors / typing indicators.
    const prune = setInterval(() => {
      const now = Date.now();
      cursorStore.prune(5000);
      setTyping((t) => (Object.values(t).some((x) => now - x.t > 3000) ? Object.fromEntries(Object.entries(t).filter(([, x]) => now - x.t <= 3000)) : t));
    }, 1000);

    return () => {
      clearInterval(prune);
      cursorStore.clear();
      s.emit('post:leave', postId);
      for (const [ev, fn] of Object.entries(h)) s.off(ev, fn);
    };
  }, [postId, load]);

  return { state, dispatch, typing, reload: load };
}
