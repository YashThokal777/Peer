import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, colorFor, domainOf, getSocket, nonce as makeNonce, throttle, timeAgo } from '../lib.js';
import { useAuth, useToast } from '../app-context.jsx';
import { usePostState } from '../usePostState.js';
import { useCommentActions } from '../useCommentActions.js';
import AssetViewer from '../components/AssetViewer.jsx';
import { ASSET_LABEL, Avatar, Icon, LevelBadge, LinkedInMark, Spinner, UserLink, VoteButton } from '../components/ui.jsx';
import { CarryOver, JobPanel, OutcomeBanner, ReviewMeta, Scorecard, TagFilter } from '../components/ReviewPanels.jsx';
import { TAGS, cropAroundPin, textAroundPin } from '../review.js';

const byTime = (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);

export default function PostPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const { state, dispatch, typing, reload } = usePostState(id, user?.id);
  const [activePinId, setActivePinId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [showResolved, setShowResolved] = useState(false);
  const [tagFilter, setTagFilter] = useState(null);
  const [compare, setCompare] = useState(false);
  const [prev, setPrev] = useState(null); // previous version: { post, pins, comments }
  const [rewriting, setRewriting] = useState(null);
  const [aiMode, setAiMode] = useState(null); // 'text' (Groq), 'image' (Claude) or null (not set up)
  useEffect(() => {
    api('/ai').then((r) => setAiMode(r.rewrite)).catch(() => setAiMode(null));
  }, []);

  const requireAuth = useCallback(() => nav(`/login?next=/p/${id}`), [nav, id]);
  const onCursor = useCallback((c) => getSocket().emit('cursor', { postId: id, ...c }), [id]);
  const sendTyping = useMemo(() => throttle((target) => getSocket().emit('typing', { postId: id, target }), 1500), [id]);

  const pins = useMemo(() => Object.values(state.pins).sort(byTime), [state.pins]);
  const numbers = useMemo(() => Object.fromEntries(pins.map((p, i) => [p.id, i + 1])), [pins]);
  const comments = useMemo(() => Object.values(state.comments).sort(byTime), [state.comments]);
  // Screen-reader names for pins: number, author, page and the opening words.
  const pinLabels = useMemo(() => Object.fromEntries(pins.map((p) => {
    const root = comments.find((c) => c.pin_id === p.id && !c.parent_comment_id);
    const words = root?.text ? `: ${root.text.length > 80 ? `${root.text.slice(0, 80)}…` : root.text}` : '';
    return [p.id, `Comment ${numbers[p.id]} by ${p.author_name || 'a reviewer'}, page ${p.page + 1}${p.resolved ? ', resolved' : ''}${words}`];
  })), [pins, comments, numbers]);

  // ---- writes (optimistic, reconciled by nonce) ----
  const { optimisticComment, sendComment, retry, discard, voteComment, deleteComment } =
    useCommentActions({ postId: id, user, dispatch, toast, requireAuth });

  async function submitPin(d) {
    const n = makeNonce();
    dispatch({
      type: 'pendingPin',
      pin: { id: `tmp-${n}`, post_id: id, page: d.page, x: d.x, y: d.y, tag: d.tag || null, created_by: user.id, author_name: user.name, created_at: new Date().toISOString(), pending: true },
      comment: optimisticComment(n, { pin_id: `tmp-${n}`, text: d.text.trim() }),
    });
    setDraft(null);
    try {
      const r = await api(`/posts/${id}/pins`, { method: 'POST', body: { page: d.page, x: d.x, y: d.y, text: d.text.trim(), tag: d.tag || undefined, client_nonce: n } });
      dispatch({ type: 'pin', pin: r.pin, comment: r.comment, nonce: n });
      setActivePinId(r.pin.id);
    } catch (err) {
      dispatch({ type: 'pendingPinFailed', nonce: n });
      setDraft(d); // give the text back so nothing is lost
      toast(err.message);
    }
  }

  async function votePost() {
    if (!user) return requireAuth();
    const p = state.post;
    const want = !p.voted;
    dispatch({ type: 'postVoted', upvotes: p.upvotes + (want ? 1 : -1), voted: want });
    try {
      const r = await api(`/posts/${id}/vote`, { method: 'PUT', body: { voted: want } });
      dispatch({ type: 'postVoted', upvotes: r.upvotes, voted: r.voted });
    } catch (err) {
      dispatch({ type: 'postVoted', upvotes: p.upvotes, voted: p.voted });
      toast(err.message);
    }
  }

  async function resolvePin(pin) {
    const want = !pin.resolved;
    dispatch({ type: 'pinUpdated', pin: { id: pin.id, resolved: want } });
    try {
      await api(`/posts/${id}/pins/${pin.id}`, { method: 'PATCH', body: { resolved: want } });
    } catch (err) {
      dispatch({ type: 'pinUpdated', pin: { id: pin.id, resolved: !want } });
      toast(err.message);
    }
  }

  async function setPinTag(pin, tag) {
    dispatch({ type: 'pinUpdated', pin: { id: pin.id, tag } });
    try {
      await api(`/posts/${id}/pins/${pin.id}`, { method: 'PATCH', body: { tag } });
    } catch (err) {
      dispatch({ type: 'pinUpdated', pin: { id: pin.id, tag: pin.tag } });
      toast(err.message);
    }
  }

  // AI rewrite. Free mode reads the words under the pin in the browser (PDF text,
  // or OCR) and sends only those; Claude mode sends a crop of the page.
  async function rewrite(pin) {
    setRewriting(pin.id);
    try {
      let body;
      if (aiMode === 'text') {
        const { pinnedText, nearbyText } = await textAroundPin(state.post, pin);
        if (!pinnedText) throw new Error('Couldn’t read any text at that spot. Move the pin onto the line you mean.');
        body = { pinned_text: pinnedText, nearby_text: nearbyText };
      } else {
        body = { image: await cropAroundPin(pin.page, pin.y), media_type: 'image/jpeg' };
      }
      const r = await api(`/posts/${id}/pins/${pin.id}/rewrite`, { method: 'POST', body });
      dispatch({ type: 'comment', comment: r.comment });
    } catch (err) {
      toast(err.message);
    } finally {
      setRewriting(null);
    }
  }

  async function deletePost() {
    if (!confirm('Delete this post for everyone?')) return;
    try {
      await api(`/posts/${id}`, { method: 'DELETE' });
      nav(state.room ? `/r/${state.room.slug}` : '/');
    } catch (err) { toast(err.message); }
  }

  // The previous version, for the carry-over list and side-by-side compare.
  const prevVersion = useMemo(() => {
    const v = state.post?.version || 1;
    return state.versions?.find((x) => x.version === v - 1) || null;
  }, [state.post?.version, state.versions]);
  useEffect(() => {
    setPrev(null); setCompare(false);
    if (!prevVersion) return;
    let alive = true;
    api(`/posts/${prevVersion.id}`).then((d) => alive && setPrev(d)).catch(() => {});
    return () => { alive = false; };
  }, [prevVersion?.id]);

  // Esc clears selection.
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && setActivePinId(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (state.status === 'loading') return <div className="center pad"><Spinner /></div>;
  if (state.status === 'deleted') return <div className="empty-state"><h2>This post was deleted</h2><Link className="btn primary" to="/rooms">Back to rooms</Link></div>;
  if (state.status === 'error') return <div className="empty-state"><h2>Couldn’t load this post</h2><p className="muted">{state.error}</p><button className="btn primary" onClick={reload}>Try again</button></div>;

  const { post, room, presence } = state;
  const others = presence.filter((u) => u.id !== user?.id);
  const typingNames = Object.values(typing).filter((t) => t.userId !== user?.id).map((t) => t.name);
  const actions = { user, voteComment, deleteComment, sendComment, retry, discard, sendTyping, requireAuth, setPinTag, rewrite, rewriting, aiMode };
  const isFeedback = post.type === 'feedback_request';
  const visibleCount = comments.filter((c) => !c.pending).length;

  const header = (
    <div className="post-header">
      <Link to={room ? `/r/${room.slug}` : '/'} className="crumb"><Icon name="arrow-left" /> {room?.name || 'Back'}</Link>
      <div className="post-title-row">
        <VoteButton voted={post.voted} count={post.upvotes} onClick={votePost} disabled={!user} />
        <div className="grow">
          <h1>{post.title || (isFeedback ? `${ASSET_LABEL[post.asset_type]} feedback` : 'Discussion')}</h1>
          <div className="byline">
            {isFeedback && <><span className="tag">{ASSET_LABEL[post.asset_type]} review</span><span>·</span></>}
            <Avatar user={{ id: post.author_id, name: post.author_name }} size={18} />
            <UserLink id={post.author_is_bot ? null : post.author_id} name={post.author_name} /><span>· {timeAgo(post.created_at)}</span>
            {post.source_url && <a href={post.source_url} target="_blank" rel="noreferrer noopener">{domainOf(post.source_url)} <Icon name="arrow-up-right" size={12} /></a>}
          </div>
        </div>
        <div className="presence">
          {others.length > 0 && (
            <>
              <span className="stack">{others.slice(0, 5).map((u) => <Avatar key={u.id} user={u} size={26} />)}</span>
              <span className="meta">{others.length === 1 ? `${others[0].name} is here` : `${others.length} others here`}</span>
            </>
          )}
          {user?.id === post.author_id && <button className="btn quiet sm" onClick={deletePost}>Delete post</button>}
        </div>
      </div>
      {post.content && <p className="post-content">{post.content}</p>}
      {isFeedback && <OutcomeBanner outcomes={state.outcomes || []} />}
      {isFeedback && (
        <ReviewMeta
          post={post} versions={state.versions || []} pins={pins} numbers={numbers} comments={comments} scores={state.scores}
          isOwner={user?.id === post.author_id} prevVersion={prevVersion} compare={compare} setCompare={setCompare}
          toast={toast} onNewVersion={(p) => nav(`/p/${p.id}`)} outcomes={state.outcomes || []} dispatch={dispatch}
        />
      )}
    </div>
  );

  if (!isFeedback) {
    return (
      <div className="page-narrow">
        {header}
        <section className="comments-section">
          <h2>{visibleCount} {visibleCount === 1 ? 'comment' : 'comments'}</h2>
          {user ? <ReplyBox label="Add a comment" placeholder="Add to the discussion…" onSend={(text) => sendComment({ text })} onTyping={() => sendTyping('post')} />
            : <p className="signin-note"><Link to={`/login?next=/p/${id}`}>Sign in</Link> to comment.</p>}
          {typingNames.length > 0 && <TypingLine names={typingNames} />}
          <CommentTree comments={comments} parentId={null} depth={0} actions={actions} />
        </section>
      </div>
    );
  }

  const visiblePins = pins.filter((p) => (showResolved || !p.resolved) && (!tagFilter || p.tag === tagFilter));
  const resolvedCount = pins.filter((p) => p.resolved).length;
  const isOwner = user?.id === post.author_id;
  const prevNumbers = prev ? Object.fromEntries([...prev.pins].sort(byTime).map((p, i) => [p.id, i + 1])) : {};

  return (
    <div className="review-layout">
      <div className="review-main">
        {header}
        <p className="viewer-hint">{user ? 'Click the spot you want to comment on, or Tab to a page and press Enter.' : 'Sign in to leave comments on this document.'}</p>
        <div className={compare && prev ? 'compare-grid' : undefined}>
          {compare && prev && (
            <div className="compare-col">
              <p className="compare-label">v{prev.post.version} · {prev.pins.filter((p) => !p.resolved).length} open</p>
              <AssetViewer
                readOnly post={prev.post} pins={prev.pins} numbers={prevNumbers} pinLabels={{}} activePinId={null} onSelectPin={() => {}}
                canComment={false} onRequireAuth={() => {}} draft={null} setDraft={() => {}} onSubmitDraft={() => {}}
                meId={user?.id} onCursor={() => {}} showResolved
              />
            </div>
          )}
          <div className={compare && prev ? 'compare-col' : undefined}>
            {compare && prev && <p className="compare-label">v{post.version} · this version</p>}
            <AssetViewer
              post={post} pins={tagFilter ? pins.filter((p) => p.tag === tagFilter) : pins} numbers={numbers} pinLabels={pinLabels} activePinId={activePinId} onSelectPin={setActivePinId}
              canComment={!!user} onRequireAuth={requireAuth} draft={draft} setDraft={setDraft} onSubmitDraft={submitPin}
              meId={user?.id} onCursor={onCursor} showResolved={showResolved}
            />
          </div>
        </div>
      </div>
      <aside className="review-panel">
        <div className="panel-head">
          <h2>{visiblePins.length ? `${visiblePins.length} open ${visiblePins.length === 1 ? 'comment' : 'comments'}` : 'Comments'}</h2>
          {resolvedCount > 0 && (
            <label className="check"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved ({resolvedCount})</label>
          )}
        </div>
        <TagFilter pins={pins} value={tagFilter} onChange={setTagFilter} />
        {typingNames.length > 0 && <TypingLine names={typingNames} />}
        {visiblePins.length === 0 && <p className="muted pad center">{tagFilter ? `No open ${TAGS[tagFilter].toLowerCase()} comments.` : 'No comments yet. Click anywhere on the document to start one.'}</p>}
        {visiblePins
          .sort((a, b) => a.page - b.page || a.y - b.y)
          .map((pin) => (
            <PinThread
              key={pin.id} pin={pin} number={numbers[pin.id]} label={pinLabels[pin.id]} active={pin.id === activePinId}
              onSelect={() => setActivePinId(pin.id === activePinId ? null : pin.id)}
              comments={comments.filter((c) => c.pin_id === pin.id)}
              canResolve={user && (user.id === post.author_id || user.id === pin.created_by)}
              onResolve={() => resolvePin(pin)} actions={actions}
            />
          ))}
        <CarryOver prev={prev} isOwner={isOwner} toast={toast} onChange={setPrev} />
        <Scorecard post={post} scores={state.scores} user={user} isOwner={isOwner} dispatch={dispatch} toast={toast} requireAuth={requireAuth} />
        <JobPanel post={post} isOwner={isOwner} dispatch={dispatch} toast={toast} />
        <details className="general">
          <summary>General comments ({comments.filter((c) => !c.pin_id && !c.pending).length})</summary>
          {user && <ReplyBox label="General comment" placeholder="Overall impressions…" onSend={(text) => sendComment({ text })} onTyping={() => sendTyping('post')} />}
          <CommentTree comments={comments.filter((c) => !c.pin_id)} parentId={null} depth={0} actions={actions} />
        </details>
      </aside>
    </div>
  );
}

export function TypingLine({ names }) {
  const label = names.length === 1 ? `${names[0]} is typing` : `${names.slice(0, 2).join(' and ')}${names.length > 2 ? ' and others' : ''} are typing`;
  // Not a live region: a teammate typing isn't worth interrupting a screen reader for.
  return <div className="typing">{label}…</div>;
}

function PinThread({ pin, number, label, active, onSelect, comments, canResolve, onResolve, actions }) {
  const ref = useRef(null);
  const root = comments.find((c) => !c.parent_comment_id);
  const replies = comments.filter((c) => c !== root);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [active]);

  return (
    <div ref={ref} className={`thread ${active ? 'active' : ''} ${pin.resolved ? 'resolved' : ''}`} onClick={onSelect}>
      <div className="thread-head">
        <button type="button" className="thread-toggle" aria-expanded={active} aria-label={label}
          onClick={(e) => { e.stopPropagation(); onSelect(); }}>
          <span className="pin-num" style={{ background: colorFor(pin.created_by) }} aria-hidden="true">{number ?? '·'}</span>
          <span className="meta" aria-hidden="true">Page {pin.page + 1}</span>
        </button>
        {pin.tag && <span className={`chip tag-${pin.tag}`}>{TAGS[pin.tag]}</span>}
        {pin.resolved && <span className="state-ok">Resolved</span>}
        <span className="grow" />
        {canResolve && !pin.pending && (
          <button className="btn quiet sm" onClick={(e) => { e.stopPropagation(); onResolve(); }}>{pin.resolved ? 'Reopen' : 'Resolve'}</button>
        )}
      </div>
      {root && <Comment c={root} actions={actions} />}
      {replies.map((c) => <Comment key={c.id} c={c} actions={actions} reply />)}
      {active && actions.user && root && !root.pending && (
        <div className="thread-tools" onClick={(e) => e.stopPropagation()}>
          <ReplyBox compact label="Reply" placeholder="Reply…" autoFocus onTyping={() => actions.sendTyping(pin.id)}
            onSend={(text) => actions.sendComment({ text, parentId: root.id, pinId: pin.id })} />
          <div className="row wrap">
            {actions.aiMode && (
              <button type="button" className="btn quiet sm" disabled={actions.rewriting === pin.id} onClick={() => actions.rewrite(pin)}>
                {actions.rewriting === pin.id ? 'Writing a suggestion…' : 'Suggest a rewrite'}
              </button>
            )}
            {actions.user.id === pin.created_by && (
              <label className="tag-edit meta">Kind
                <select value={pin.tag || ''} onChange={(e) => actions.setPinTag(pin, e.target.value || null)}>
                  <option value="">None</option>
                  {Object.entries(TAGS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>
      )}
      {!active && replies.length > 0 && <span className="meta">{replies.length} {replies.length === 1 ? 'reply' : 'replies'}</span>}
    </div>
  );
}

export function CommentTree({ comments, parentId, depth, actions }) {
  const kids = comments.filter((c) => (c.parent_comment_id || null) === parentId);
  if (!kids.length) return null;
  return (
    <div className={depth ? 'replies' : 'comment-list'}>
      {kids.map((c) => (
        <div key={c.id}>
          <Comment c={c} actions={actions} canReply={depth < 4} />
          <CommentTree comments={comments} parentId={c.id} depth={depth + 1} actions={actions} />
        </div>
      ))}
    </div>
  );
}

function Comment({ c, actions, reply, canReply }) {
  const [replying, setReplying] = useState(false);
  const mine = actions.user?.id === c.user_id;
  return (
    <div className={`comment ${reply ? 'is-reply' : ''} ${c.pending ? 'pending' : ''} ${c.failed ? 'failed' : ''}`} onClick={(e) => canReply !== undefined && e.stopPropagation()}>
      <Avatar user={{ id: c.user_id, name: c.author_name }} size={22} />
      <div className="comment-body">
        <div className="comment-meta">
          {c.is_ai ? <b>{c.author_name}</b> : <UserLink id={c.user_id} name={c.author_name || 'Deleted user'} />}
          {c.author_linkedin && <LinkedInMark />}
          {c.is_ai && <span className="chip ai">AI suggestion</span>}
          {!c.is_ai && <LevelBadge reputation={c.author_reputation} />}
          <span>{c.failed ? 'not sent' : c.pending ? 'sending…' : timeAgo(c.created_at)}</span>
        </div>
        <p className={c.is_ai ? 'ai-text' : undefined}>{c.text}</p>
        <div className="comment-actions" onClick={(e) => e.stopPropagation()}>
          {c.failed ? (
            <>
              <button className="link" onClick={() => actions.retry(c)}>Retry</button>
              <button className="link" onClick={() => actions.discard(c)}>Discard</button>
            </>
          ) : (
            <>
              <VoteButton small voted={c.voted} count={c.upvotes} onClick={() => actions.voteComment(c)} disabled={!actions.user || c.pending} />
              {canReply && actions.user && !c.pending && <button className="link" onClick={() => setReplying((r) => !r)}>Reply</button>}
              {c.is_ai && <button className="link" onClick={() => navigator.clipboard?.writeText(c.text.split(/\nWhy:/)[0].trim())}>Copy</button>}
              {mine && !c.pending && <button className="link danger" onClick={() => actions.deleteComment(c)}>Delete</button>}
            </>
          )}
        </div>
        {replying && (
          <ReplyBox compact autoFocus label={`Reply to ${c.author_name}`} placeholder={`Reply to ${c.author_name}…`} onTyping={() => actions.sendTyping(c.id)}
            onSend={(text) => { actions.sendComment({ text, parentId: c.id, pinId: c.pin_id }); setReplying(false); }} />
        )}
      </div>
    </div>
  );
}

export function ReplyBox({ onSend, placeholder, label, compact, autoFocus, onTyping }) {
  const [text, setText] = useState('');
  const send = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText('');
  };
  return (
    <div className={`reply-box ${compact ? 'compact' : ''}`}>
      <textarea
        rows={compact ? 1 : 2} value={text} placeholder={placeholder} aria-label={label || placeholder} autoFocus={autoFocus} maxLength={4000}
        onChange={(e) => { setText(e.target.value); onTyping?.(); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
      />
      <button className="btn primary sm" disabled={!text.trim()} onClick={send}>Send</button>
    </div>
  );
}
