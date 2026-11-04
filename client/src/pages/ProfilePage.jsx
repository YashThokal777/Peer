// Public reviewer profile: level, karma, what their reviews led to, and a
// link they can share on LinkedIn. The owner can edit it and connect LinkedIn, Google or GitHub.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, timeAgo } from '../lib.js';
import { useAuth, useToast } from '../app-context.jsx';
import { ASSET_LABEL, Avatar, LevelBadge, LinkedInMark, PROVIDER_LABEL, PROVIDER_ORDER, ProviderMark, Spinner } from '../components/ui.jsx';
import { LEVELS, levelOf } from '../levels.js';

export default function ProfilePage() {
  const { id } = useParams();
  const { user, setUser, signOut } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [roles, setRoles] = useState([]);
  const [providers, setProviders] = useState({});

  const load = () => {
    setError('');
    api(`/users/${id}`).then(setData).catch((e) => setError(e.status === 404 ? 'There’s no profile here.' : e.message));
  };
  useEffect(() => { setData(null); setEditing(false); load(); }, [id]);
  useEffect(() => {
    api('/reviews/roles').then((d) => setRoles(d.roles)).catch(() => {});
    api('/auth/providers').then(setProviders).catch(() => {});
  }, []);

  if (error) return <div className="empty-state"><h2>{error}</h2><Link className="btn primary" to="/review">Back to reviews</Link></div>;
  if (!data) return <div className="center pad"><Spinner /></div>;

  const { profile: p, stats, helped } = data;
  const mine = user?.id === p.id;
  const level = levelOf(p.reputation);
  const base = level.min;
  const pct = p.next_level ? Math.round(((p.reputation - base) / (p.next_level.at - base)) * 100) : 100;
  const profileUrl = `${location.origin}/u/${p.id}`;
  const shareText = stats.interviews || stats.offers
    ? `I've reviewed ${stats.reviews} resumes on Peer, and ${stats.interviews + stats.offers} of the people I helped got interviews or offers.`
    : `I review resumes on Peer. ${stats.reviews} reviewed so far.`;

  async function connect(name) {
    try {
      const r = await api(`/auth/${name}/start`, { method: 'POST', body: { link: true, next: `/u/${p.id}` } });
      location.assign(r.url);
    } catch (e) { toast(e.message); }
  }
  async function disconnect(name) {
    try {
      const r = await api(`/auth/${name}`, { method: 'DELETE' });
      setUser(r.user); load();
      toast(`${PROVIDER_LABEL[name]} disconnected.`, 'ok');
    } catch (e) { toast(e.message); }
  }
  const signIns = PROVIDER_ORDER.filter((n) => providers[n]);
  const connected = user?.connected || {};
  // Keep at least one way in: a password or another connected account.
  const canDisconnect = (name) => user?.has_password || PROVIDER_ORDER.some((n) => n !== name && connected[n]);
  async function copy() {
    try { await navigator.clipboard.writeText(profileUrl); toast('Profile link copied.', 'ok'); } catch { toast('Couldn’t copy. The link is in the address bar.'); }
  }

  return (
    <div className="page-narrow profile">
      <header className="profile-head">
        <Avatar user={p} size={64} />
        <div className="grow">
          <h1>{p.name} {p.linkedin_verified && <LinkedInMark />}</h1>
          {p.headline && <p className="profile-headline">{p.headline}</p>}
          <p className="meta">
            Joined {new Date(p.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            {p.linkedin_url && <> · <a href={p.linkedin_url} target="_blank" rel="noreferrer noopener">LinkedIn profile</a></>}
          </p>
        </div>
      </header>

      <div className="profile-actions row wrap">
        <a className="btn primary sm" target="_blank" rel="noreferrer noopener"
          href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(profileUrl)}`}
          title={shareText}>Share on LinkedIn</a>
        <button type="button" className="btn sm" onClick={copy}>Copy profile link</button>
        {mine && !editing && <button type="button" className="btn quiet sm" onClick={() => setEditing(true)}>Edit profile</button>}
        {mine && <button type="button" className="btn quiet sm profile-signout" onClick={signOut}>Sign out</button>}
      </div>

      {mine && editing && <ProfileForm user={user} roles={roles} onCancel={() => setEditing(false)}
        onSaved={(u) => { setUser(u); setEditing(false); load(); toast('Profile saved.', 'ok'); }} toast={toast} />}

      <section className="level-card surface" aria-label="Karma and level">
        <div className="row">
          <LevelBadge reputation={p.reputation} always />
          <b className="grow">{p.reputation} karma</b>
          {p.next_level && <span className="meta">{p.next_level.at - p.reputation} to {p.next_level.label}</span>}
        </div>
        <span className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={p.next_level ? `Progress to ${p.next_level.label}` : 'Top level'}>
          <span style={{ width: `${pct}%` }} />
        </span>
        <ol className="level-steps">
          {LEVELS.map((l) => <li key={l.id} className={p.reputation >= l.min ? 'reached' : undefined}><span>{l.label}</span><span className="meta">{l.min}</span></li>)}
        </ol>
      </section>

      <dl className="stat-grid">
        <div><dt>Documents reviewed</dt><dd>{stats.reviews}</dd></div>
        <div><dt>Comments fixed</dt><dd>{stats.fixes}</dd></div>
        <div><dt>Upvotes</dt><dd>{stats.upvotes}</dd></div>
        <div className={stats.interviews ? 'hi' : undefined}><dt>Interviews helped</dt><dd>{stats.interviews}</dd></div>
        <div className={stats.offers ? 'hi' : undefined}><dt>Offers helped</dt><dd>{stats.offers}</dd></div>
      </dl>

      {p.review_roles?.length > 0 && (
        <section className="list-section">
          <h2>Reviews for</h2>
          <div className="chips">{p.review_roles.map((r) => <span key={r} className="chip">{roles.find((x) => x.id === r)?.label || r}</span>)}</div>
        </section>
      )}

      <section className="list-section">
        <h2>What their reviews led to</h2>
        {helped.length === 0 ? (
          <p className="meta">{mine ? 'When someone you reviewed gets an interview or offer and says so, it shows up here.' : 'Nothing reported yet.'}</p>
        ) : (
          <ul className="helped-list">
            {helped.map((h, i) => (
              <li key={i}>
                <b>{h.kind === 'offer' ? 'Offer' : 'Interview'}{h.company ? ` at ${h.company}` : ''}</b>
                <span className="meta">{ASSET_LABEL[h.asset_type]}{h.target_role ? ` for ${h.target_role}` : ''} · {timeAgo(h.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {mine && signIns.length > 0 && (
        <section className="list-section">
          <h2>Sign-in methods</h2>
          <p className="meta">Connect more than one so you can still get in if one stops working. Peer only gets your name and email.</p>
          <ul className="signin-list">
            {signIns.map((name) => (
              <li key={name} className="row wrap">
                <ProviderMark name={name} />
                <p className="grow">
                  <b>{PROVIDER_LABEL[name]}</b>
                  <span className="meta">
                    {connected[name] ? ' · Connected' : ' · Not connected'}
                    {name === 'linkedin' && connected[name] && <> · your name shows the <LinkedInMark /> mark</>}
                  </span>
                </p>
                {connected[name]
                  ? canDisconnect(name) && <button type="button" className="btn quiet sm" onClick={() => disconnect(name)}>Disconnect</button>
                  : <button type="button" className="btn sm" onClick={() => connect(name)}>Connect</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ProfileForm({ user, roles, onCancel, onSaved, toast }) {
  const [f, setF] = useState({ name: user.name, headline: user.headline || '', linkedin_url: user.linkedin_url || '', review_roles: user.review_roles || [] });
  const [busy, setBusy] = useState(false);
  const toggle = (id) => setF((x) => ({ ...x, review_roles: x.review_roles.includes(id) ? x.review_roles.filter((r) => r !== id) : x.review_roles.length >= 5 ? x.review_roles : [...x.review_roles, id] }));
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try { onSaved((await api('/users/me', { method: 'PATCH', body: f })).user); } catch (err) { toast(err.message); } finally { setBusy(false); }
  }
  return (
    <form className="surface profile-form" onSubmit={save}>
      <label className="field"><span>Name</span><input value={f.name} required maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="field"><span>Headline <span className="muted">(optional)</span></span>
        <input value={f.headline} maxLength={120} placeholder="Senior backend engineer, ex-Razorpay" onChange={(e) => setF({ ...f, headline: e.target.value })} />
      </label>
      <label className="field"><span>LinkedIn profile link <span className="muted">(optional)</span></span>
        <input type="url" value={f.linkedin_url} maxLength={200} placeholder="https://www.linkedin.com/in/your-name" onChange={(e) => setF({ ...f, linkedin_url: e.target.value })} />
      </label>
      <div className="field"><span>Roles you can review <span className="muted">(up to 5)</span></span>
        <div className="chips">
          {roles.map((r) => (
            <button key={r.id} type="button" className={`chip ${f.review_roles.includes(r.id) ? 'on' : ''}`} aria-pressed={f.review_roles.includes(r.id)}
              disabled={!f.review_roles.includes(r.id) && f.review_roles.length >= 5} onClick={() => toggle(r.id)}>{r.label}</button>
          ))}
        </div>
      </div>
      <div className="row end">
        <button type="button" className="btn quiet sm" onClick={onCancel}>Cancel</button>
        <button className="btn primary sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}
