// Comment writes shared by the post page and the news reader's discussion
// panel: optimistic insert, reconciled by nonce, rolled back with a toast.
import { api, nonce as makeNonce } from './lib.js';

export function useCommentActions({ postId, user, dispatch, toast, requireAuth }) {
  const optimisticComment = (n, fields) => ({
    id: `tmp-${n}`, nonce: n, post_id: postId, user_id: user.id, author_name: user.name,
    upvotes: 0, voted: false, created_at: new Date().toISOString(), pending: true, ...fields,
  });

  async function sendComment({ text, parentId, pinId, n = makeNonce() }) {
    dispatch({ type: 'pending', comment: optimisticComment(n, { text, parent_comment_id: parentId || null, pin_id: pinId || null }) });
    try {
      const r = await api(`/posts/${postId}/comments`, { method: 'POST', body: { text, parent_comment_id: parentId || undefined, client_nonce: n } });
      dispatch({ type: 'comment', comment: r.comment, nonce: n });
    } catch (err) {
      dispatch({ type: 'pendingFailed', nonce: n });
      toast(err.message);
    }
  }
  const retry = (c) => sendComment({ text: c.text, parentId: c.parent_comment_id, pinId: c.pin_id, n: c.nonce });
  const discard = (c) => dispatch({ type: 'discardPending', nonce: c.nonce });

  async function voteComment(c) {
    if (!user) return requireAuth();
    if (c.pending) return;
    const want = !c.voted;
    dispatch({ type: 'commentVoted', commentId: c.id, upvotes: c.upvotes + (want ? 1 : -1), voted: want });
    try {
      const r = await api(`/comments/${c.id}/vote`, { method: 'PUT', body: { voted: want } });
      dispatch({ type: 'commentVoted', commentId: c.id, upvotes: r.upvotes, voted: r.voted });
    } catch (err) {
      dispatch({ type: 'commentVoted', commentId: c.id, upvotes: c.upvotes, voted: c.voted });
      toast(err.message);
    }
  }

  async function deleteComment(c) {
    if (!confirm(c.pin_id && !c.parent_comment_id ? 'Delete this pin and its whole thread?' : 'Delete this comment?')) return;
    try {
      await api(`/comments/${c.id}`, { method: 'DELETE' });
      dispatch({ type: 'commentDeleted', commentId: c.id, pinId: c.pin_id && !c.parent_comment_id ? c.pin_id : null });
    } catch (err) { toast(err.message); }
  }

  return { optimisticComment, sendComment, retry, discard, voteComment, deleteComment };
}
