// "Needs review": documents with the fewest comments first, matched to the
// roles a reviewer knows. Reviewing others moves your own posts up.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, timeAgo } from '../lib.js';
import { useAuth, useToast } from '../app-context.jsx';
import { ASSET_LABEL, Avatar, LevelBadge, LinkedInMark, Spinner, UserLink } from '../components/ui.jsx';
import EventsPanel from '../components/EventsPanel.jsx';
import { ROAST } from '../review.js';
import { KARMA_RULES } from '../levels.js';

export default function ReviewQueuePage() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [roles, setRoles] = useState([]);
  const [scope, setScope] = useState('mine'); // 'mine' = my roles, 'all'
  const [type, setType] = useState('');
  const [data, setData] = useState(null);
  const [more, setMore] = useState(false);
  const [leaders, setLeaders] = useState([]);
  const [editingRoles, setEditingRoles] = useState(false);
  const [picked, setPicked] = useState(user?.review_roles || []);

  useEffect(() => {
    api('/reviews/roles').then((d) => setRoles(d.roles)).catch(() => {});
    api('/reviews/leaders').then((d) => setLeaders(d.reviewers)).catch(() => {});
  }, []);
  useEffect(() => { setPicked(user?.review_roles || []); }, [user?.review_roles?.join()]);

  const myRoles = user?.review_roles || [];
  const useAll = scope === 'all' || !myRoles.length;
  const query = (offset = 0) => `/reviews/queue?${new URLSearchParams({ ...(useAll ? { roles: 'all' } : {}), ...(type ? { type } : {}), offset })}`;

  useEffect(() => {
    // Ignore a slower earlier response so it can't overwrite the current filter's results.
    let alive = true;
    setData(null);
    api(query()).then((d) => alive && setData(d)).catch((e) => { if (alive) { toast(e.message); setData({ posts: [], nextOffset: null }); } });
    return () => { alive = false; };
  }, [scope, type, user?.id, myRoles.join()]);

  async function loadMore() {
    setMore(true);
    try {
      const d = await api(query(data.nextOffset));
      setData((x) => ({ ...d, posts: [...x.posts, ...d.posts.filter((p) => !x.posts.some((q) => q.id === p.id))] }));
    } catch (e) { toast(e.message); } finally { setMore(false); }
  }

  async function saveRoles() {
    try {
      const r = await api('/users/me', { method: 'PATCH', body: { review_roles: picked } });
      setUser(r.user);
      setEditingRoles(false);
      setScope('mine');
    } catch (e) { toast(e.message); }
  }
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 5 ? p : [...p, id]));
  const roleLabel = (id) => roles.find((r) => r.id === id)?.label || id;

  const askRoles = user && (editingRoles || (!myRoles.length && roles.length > 0));

  return (
    <div className="queue-layout">
      <section>
        <div className="page-head">
          <div>
            <h1>Needs review</h1>
            <p className="measure">Resumes and decks with the fewest comments come first. Every comment that gets fixed earns you karma, and if the person lands an interview, you hear about it.</p>
          </div>
        </div>

        {askRoles && (
          <div className="surface role-picker">
            <h2 className="h3-size">Which roles can you review?</h2>
            <p className="meta">Pick up to five. You’ll see posts for these roles first.</p>
            <div className="chips">
              {roles.map((r) => (
                <button key={r.id} type="button" className={`chip ${picked.includes(r.id) ? 'on' : ''}`} aria-pressed={picked.includes(r.id)}
                  disabled={!picked.includes(r.id) && picked.length >= 5} onClick={() => toggle(r.id)}>{r.label}</button>
              ))}
            </div>
            <div className="row end">
              {editingRoles && <button type="button" className="btn quiet sm" onClick={() => { setEditingRoles(false); setPicked(myRoles); }}>Cancel</button>}
              <button type="button" className="btn primary sm" disabled={!picked.length} onClick={saveRoles}>Save roles</button>
            </div>
          </div>
        )}

        <div className="queue-filters">
          {myRoles.length > 0 && (
            <div className="seg" role="group" aria-label="Which posts">
              <button type="button" className={scope === 'mine' ? 'on' : ''} aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>My roles</button>
              <button type="button" className={scope === 'all' ? 'on' : ''} aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Everything</button>
            </div>
          )}
          <div className="seg" role="group" aria-label="Document type">
            {[['', 'All'], ['resume', 'Resumes'], ['pitch_deck', 'Decks']].map(([v, l]) => (
              <button key={v} type="button" className={type === v ? 'on' : ''} aria-pressed={type === v} onClick={() => setType(v)}>{l}</button>
            ))}
          </div>
          {myRoles.length > 0 && !editingRoles && (
            <span className="meta">{myRoles.map(roleLabel).join(', ')} · <button type="button" className="link" onClick={() => setEditingRoles(true)}>Change</button></span>
          )}
        </div>

        {!data && <div className="center pad"><Spinner /></div>}
        {data && data.posts.length === 0 && (
          <div className="queue-empty">
            <p><b>{useAll ? 'Everything has feedback.' : 'Nothing waiting in your roles.'}</b></p>
            <p className="meta">{useAll ? 'New posts show up here as people share them.' : 'Try “Everything”, or add more roles.'}</p>
          </div>
        )}
        <div className="list">
          {data?.posts.map((p) => <QueueRow key={p.id} post={p} />)}
        </div>
        {data?.nextOffset != null && (
          <div className="center pad"><button type="button" className="btn" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Show more'}</button></div>
        )}
      </section>

      <aside className="queue-side">
        {user && data?.me && <BoostCard me={data.me} />}
        {!user && <p className="signin-note"><Link to="/login?next=/review">Sign in</Link> to review and earn karma.</p>}
        <EventsPanel showRoom title="Live review hours" />
        {leaders.length > 0 && (
          <section className="top-reviewers">
            <h2>Top reviewers</h2>
            <ol>
              {leaders.map((u) => (
                <li key={u.id}>
                  <Avatar user={u} size={22} /> <UserLink id={u.id} name={u.name} className="grow" />
                  {u.linkedin_verified && <LinkedInMark />}
                  <span className="meta" title="Karma">{u.reputation}</span>
                  <LevelBadge reputation={u.reputation} />
                </li>
              ))}
            </ol>
          </section>
        )}
        <details className="panel-section karma-rules">
          <summary><h3>How karma works</h3></summary>
          <dl>{KARMA_RULES.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <p className="meta">Helper at 15, Expert at 50 (can host live review hours), Mentor at 150.</p>
        </details>
      </aside>
    </div>
  );
}

function BoostCard({ me }) {
  const left = Math.max(me.needed - me.gave, 0);
  return (
    <div className={`surface boost ${me.boosted ? 'on' : ''}`}>
      {me.boosted ? (
        <>
          <b>Your posts are moving up the queue</b>
          <p className="meta">You reviewed {me.gave} {me.gave === 1 ? 'document' : 'documents'} in the last 30 days. Thanks for giving back.</p>
        </>
      ) : (
        <>
          <b>Review {left} more to move your own posts up</b>
          <p className="meta">People who review others get reviewed first. You’ve done {me.gave} of {me.needed} this month.</p>
        </>
      )}
      <span className="bar" aria-hidden="true"><span style={{ width: `${Math.min(me.gave / me.needed, 1) * 100}%` }} /></span>
    </div>
  );
}

function QueueRow({ post }) {
  return (
    <article className="queue-row">
      <div className="grow">
        <div className="byline">
          <span className="tag">{ASSET_LABEL[post.asset_type]}</span>
          {post.version > 1 && <span className="chip">v{post.version}</span>}
          {post.roast_level && <span className="chip">{ROAST[post.roast_level]?.label}</span>}
          {post.boosted && <span className="chip boosted" title="This person reviews other people’s documents">Reviews others</span>}
        </div>
        <Link to={`/p/${post.id}`} className="post-link">
          <h2 className="h3-size">{post.title || `${ASSET_LABEL[post.asset_type]} feedback`}</h2>
        </Link>
        <p className="meta">
          {post.target_role && <>For <b>{post.target_role}</b> · </>}
          <UserLink id={post.author_id} name={post.author_name} /> · {timeAgo(post.created_at)} · <Link to={`/r/${post.room_slug}`}>{post.room_name}</Link>
        </p>
      </div>
      <div className="queue-cta">
        <span className={`meta ${post.pin_count ? '' : 'fresh-need'}`}>{post.pin_count ? `${post.pin_count} ${post.pin_count === 1 ? 'comment' : 'comments'}` : 'No comments yet'}</span>
        <Link className="btn sm" to={`/p/${post.id}`}>Review</Link>
      </div>
    </article>
  );
}
