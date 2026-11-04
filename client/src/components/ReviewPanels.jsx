// Roast-my-resume panels for the review page: progress and owner actions,
// the scorecard, the job description with its keyword check, and the
// carry-over list of comments still open on the previous version.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib.js';
import Redactor from './Redactor.jsx';
import { Icon, Spinner } from './ui.jsx';
import {
  ROAST, SCORE_KEYS, SCORE_LABELS, TAGS, buildFeedbackPdf, documentText, downloadBlob, keywordGap,
} from '../review.js';

const slug = (s) => (s || 'feedback').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'feedback';

export function ReviewMeta({ post, versions, pins, numbers, comments, scores, isOwner, prevVersion, compare, setCompare, toast, onNewVersion, outcomes, dispatch }) {
  const [busy, setBusy] = useState('');
  const [file, setFile] = useState(null);
  const [redacting, setRedacting] = useState(false);
  const [hidden, setHidden] = useState(0);
  const inputRef = useRef(null);
  const total = pins.filter((p) => !p.pending).length;
  const fixed = pins.filter((p) => p.resolved).length;

  async function download() {
    setBusy('download');
    try {
      downloadBlob(await buildFeedbackPdf({ post, pins, numbers, comments, scores }), `${slug(post.title)}-v${post.version || 1}-feedback.pdf`);
    } catch (e) { console.error(e); toast('Couldn’t build the PDF. Try again.'); } finally { setBusy(''); }
  }
  async function ping() {
    setBusy('ping');
    try {
      const r = await api(`/posts/${post.id}/ping-reviewers`, { method: 'POST' });
      toast(r.notified ? `Asked ${r.notified} ${r.notified === 1 ? 'reviewer' : 'reviewers'} for another look.` : 'Nobody has reviewed this yet, so there’s no one to ask.', 'ok');
    } catch (e) { toast(e.message); } finally { setBusy(''); }
  }
  async function uploadVersion() {
    setBusy('upload');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api(`/posts/${post.id}/versions`, { method: 'POST', form: fd });
      setFile(null); setHidden(0);
      onNewVersion(r.post);
    } catch (e) { toast(e.message); } finally { setBusy(''); }
  }

  return (
    <div className="review-meta">
      <div className="row wrap">
        {post.roast_level && <span className="chip" title={ROAST[post.roast_level]?.hint}>{ROAST[post.roast_level]?.label} roast</span>}
        {post.target_role && <span className="meta">For: <b>{post.target_role}</b></span>}
        {versions.length > 1 && (
          <nav className="versions" aria-label="Versions">
            {versions.map((v) => (
              <Link key={v.id} to={`/p/${v.id}`} className={v.id === post.id ? 'on' : ''} aria-current={v.id === post.id ? 'page' : undefined}>v{v.version}</Link>
            ))}
          </nav>
        )}
      </div>

      {total > 0 && (
        <div className="progress" aria-label={`${fixed} of ${total} comments fixed`}>
          <span className="bar"><span style={{ width: `${(fixed / total) * 100}%` }} /></span>
          <span className="meta">{fixed} of {total} fixed</span>
        </div>
      )}

      <div className="row wrap">
        {isOwner && (
          <>
            <label className="btn sm">
              <input ref={inputRef} type="file" className="sr-only" accept="application/pdf,image/png,image/jpeg,image/webp"
                onChange={(e) => { setFile(e.target.files?.[0] || null); setHidden(0); e.target.value = ''; }} />
              Upload new version
            </label>
            <button type="button" className="btn sm" disabled={busy === 'ping'} onClick={ping}>Ask for another look</button>
          </>
        )}
        <button type="button" className="btn quiet sm" disabled={busy === 'download'} onClick={download}>
          {busy === 'download' ? 'Building PDF…' : 'Download feedback'}
        </button>
        {prevVersion && (
          <button type="button" className="btn quiet sm" aria-pressed={compare} onClick={() => setCompare(!compare)}>
            {compare ? 'Stop comparing' : `Compare with v${prevVersion.version}`}
          </button>
        )}
      </div>

      {isOwner && <OutcomeControls post={post} outcomes={outcomes} dispatch={dispatch} toast={toast} />}

      {file && (
        <div className="surface new-version">
          {redacting ? (
            <Redactor file={file} onCancel={() => setRedacting(false)} onDone={(f, n) => { setFile(f); setHidden(n); setRedacting(false); }} />
          ) : (
            <div className="row wrap">
              <span className="grow"><b>{file.name}</b>{hidden ? <span className="state-ok"> · {hidden} areas hidden</span> : null}</span>
              <button type="button" className="btn quiet sm" onClick={() => setFile(null)}>Cancel</button>
              <button type="button" className="btn sm" onClick={() => setRedacting(true)}>Hide personal details</button>
              <button type="button" className="btn primary sm" disabled={busy === 'upload'} onClick={uploadVersion}>
                {busy === 'upload' ? 'Uploading…' : `Post as v${Math.max(...versions.map((v) => v.version), post.version || 1) + 1}`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const OUTCOME_LABEL = { interview: 'Got an interview', offer: 'Got an offer' };

// Shown to everyone: what this resume led to.
export function OutcomeBanner({ outcomes }) {
  if (!outcomes.length) return null;
  return (
    <div className="outcome-banner" role="status">
      {outcomes.map((o) => (
        <span key={o.kind} className="outcome">
          <Icon name="check" size={14} /> {OUTCOME_LABEL[o.kind]}{o.company ? ` at ${o.company}` : ''}
        </span>
      ))}
    </div>
  );
}

// The author reports an interview or offer. Every reviewer gets +10 karma
// and a notification, which is the main reason people keep reviewing.
function OutcomeControls({ post, outcomes, dispatch, toast }) {
  const [kind, setKind] = useState(null);
  const [company, setCompany] = useState('');
  const [busy, setBusy] = useState(false);
  const has = (k) => outcomes.some((o) => o.kind === k);

  async function report(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(`/posts/${post.id}/outcomes`, { method: 'POST', body: { kind, company } });
      dispatch({ type: 'outcomes', outcomes: r.outcomes });
      toast(r.credited ? `Nice! We told your ${r.credited} ${r.credited === 1 ? 'reviewer' : 'reviewers'} their feedback helped.` : 'Saved.', 'ok');
      setKind(null); setCompany('');
    } catch (err) { toast(err.message); } finally { setBusy(false); }
  }
  async function undo(k) {
    if (!confirm('Remove this? Your reviewers lose the karma it gave them.')) return;
    try {
      const r = await api(`/posts/${post.id}/outcomes/${k}`, { method: 'DELETE' });
      dispatch({ type: 'outcomes', outcomes: r.outcomes });
    } catch (err) { toast(err.message); }
  }

  if (kind) {
    return (
      <form className="surface outcome-form" onSubmit={report}>
        <p><b>{kind === 'interview' ? 'Congratulations on the interview!' : 'Congratulations on the offer!'}</b> Your reviewers will hear that their feedback helped, and each gets +10 karma.</p>
        <label className="field"><span>Company <span className="muted">(optional)</span></span>
          <input value={company} maxLength={80} autoFocus onChange={(e) => setCompany(e.target.value)} placeholder="Stripe" />
          <small>Shown on this post and on your reviewers’ profiles. Leave it empty to keep it private.</small>
        </label>
        <div className="row end">
          <button type="button" className="btn quiet sm" onClick={() => setKind(null)}>Cancel</button>
          <button className="btn primary sm" disabled={busy}>{busy ? 'Saving…' : 'Tell my reviewers'}</button>
        </div>
      </form>
    );
  }

  return (
    <div className="row wrap outcome-actions">
      {!has('interview') && <button type="button" className="btn sm" onClick={() => setKind('interview')}>I got an interview</button>}
      {!has('offer') && <button type="button" className="btn sm" onClick={() => setKind('offer')}>I got an offer</button>}
      {outcomes.map((o) => (
        <button key={o.kind} type="button" className="link meta" onClick={() => undo(o.kind)}>Remove “{OUTCOME_LABEL[o.kind].toLowerCase()}”</button>
      ))}
    </div>
  );
}

export function TagFilter({ pins, value, onChange }) {
  const counts = {};
  for (const p of pins) if (p.tag) counts[p.tag] = (counts[p.tag] || 0) + 1;
  const used = Object.keys(TAGS).filter((k) => counts[k]);
  if (!used.length) return null;
  return (
    <div className="tag-filter" role="group" aria-label="Filter comments by kind">
      <button type="button" className={`chip ${!value ? 'on' : ''}`} aria-pressed={!value} onClick={() => onChange(null)}>All</button>
      {used.map((k) => (
        <button key={k} type="button" className={`chip tag-${k} ${value === k ? 'on' : ''}`} aria-pressed={value === k}
          onClick={() => onChange(value === k ? null : k)}>{TAGS[k]} <span className="count">{counts[k]}</span></button>
      ))}
    </div>
  );
}

export function Scorecard({ post, scores, user, isOwner, dispatch, toast, requireAuth }) {
  const [mine, setMine] = useState(scores?.mine || null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setMine(scores?.mine || null); }, [scores?.mine]);
  const complete = mine && SCORE_KEYS.every((k) => mine[k]);
  const changed = complete && SCORE_KEYS.some((k) => mine[k] !== scores?.mine?.[k]);

  async function save() {
    setSaving(true);
    try {
      const r = await api(`/posts/${post.id}/score`, { method: 'PUT', body: mine });
      dispatch({ type: 'scored', ...r.scores });
      toast('Scores saved.', 'ok');
    } catch (e) { toast(e.message); } finally { setSaving(false); }
  }

  return (
    <section className="panel-section" aria-labelledby="scorecard-h">
      <h3 id="scorecard-h">Scorecard {scores?.count ? <span className="meta">· {scores.count} {scores.count === 1 ? 'reviewer' : 'reviewers'}</span> : null}</h3>
      {scores?.avg ? (
        <dl className="scores">
          {SCORE_KEYS.map((k) => (
            <div key={k}>
              <dt>{SCORE_LABELS[k]}</dt>
              <dd><span className="bar"><span style={{ width: `${(scores.avg[k] / 5) * 100}%` }} /></span><span className="num">{scores.avg[k]}</span></dd>
            </div>
          ))}
        </dl>
      ) : <p className="meta">No scores yet.</p>}
      {!isOwner && (user ? (
        <div className="score-form">
          <p className="meta">{scores?.mine ? 'Your scores' : 'Add your scores (1 is weak, 5 is strong)'}</p>
          {SCORE_KEYS.map((k) => (
            <div key={k} className="score-row">
              <span id={`score-${k}`}>{SCORE_LABELS[k]}</span>
              <div className="seg small" role="group" aria-labelledby={`score-${k}`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" className={mine?.[k] === n ? 'on' : ''} aria-pressed={mine?.[k] === n}
                    aria-label={`${SCORE_LABELS[k]} ${n} of 5`} onClick={() => setMine((m) => ({ ...(m || {}), [k]: n }))}>{n}</button>
                ))}
              </div>
            </div>
          ))}
          <button type="button" className="btn sm" disabled={!changed || saving} onClick={save}>{saving ? 'Saving…' : 'Save scores'}</button>
        </div>
      ) : <p className="meta"><button type="button" className="link" onClick={requireAuth}>Sign in</button> to add your scores.</p>)}
    </section>
  );
}

export function JobPanel({ post, isOwner, dispatch, toast }) {
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState(post.target_role || '');
  const [jd, setJd] = useState(post.job_description || '');
  const [roast, setRoast] = useState(post.roast_level || 'honest');
  const [gap, setGap] = useState(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => { setGap(null); }, [post.job_description, post.id]);

  if (!isOwner && !post.job_description && !post.target_role) return null;

  async function save() {
    try {
      const r = await api(`/posts/${post.id}`, { method: 'PATCH', body: { target_role: role, job_description: jd, roast_level: roast } });
      dispatch({ type: 'postUpdated', post: r.post });
      setEditing(false);
    } catch (e) { toast(e.message); }
  }
  async function check() {
    setChecking(true);
    try {
      const text = await documentText(post);
      setGap(text ? keywordGap(post.job_description, text) : { error: 'The keyword check needs a PDF with selectable text. Images and redacted PDFs are pictures of text, so they can’t be read.' });
    } catch (e) { console.error(e); setGap({ error: 'Couldn’t read the document.' }); } finally { setChecking(false); }
  }

  if (editing) {
    return (
      <section className="panel-section">
        <h3>What you’re applying for</h3>
        <div className="field"><span id="edit-roast">Roast level</span>
          <div className="seg" role="group" aria-labelledby="edit-roast">
            {Object.entries(ROAST).map(([k, r]) => (
              <button key={k} type="button" className={roast === k ? 'on' : ''} aria-pressed={roast === k} onClick={() => setRoast(k)}>{r.label}</button>
            ))}
          </div>
        </div>
        <label className="field"><span>Role</span><input value={role} maxLength={120} onChange={(e) => setRole(e.target.value)} /></label>
        <label className="field"><span>Job description</span><textarea rows={6} value={jd} maxLength={8000} onChange={(e) => setJd(e.target.value)} /></label>
        <div className="row end">
          <button type="button" className="btn quiet sm" onClick={() => setEditing(false)}>Cancel</button>
          <button type="button" className="btn sm" onClick={save}>Save</button>
        </div>
      </section>
    );
  }

  return (
    <section className="panel-section" aria-labelledby="job-h">
      <div className="row">
        <h3 id="job-h" className="grow">Job description</h3>
        {isOwner && <button type="button" className="link" onClick={() => setEditing(true)}>Edit</button>}
      </div>
      {post.target_role && <p className="meta">Applying for <b>{post.target_role}</b></p>}
      {post.job_description ? (
        <>
          <details>
            <summary className="meta">Show the job post</summary>
            <p className="jd-text">{post.job_description}</p>
          </details>
          {!gap && <button type="button" className="btn sm" disabled={checking} onClick={check}>{checking ? 'Checking…' : 'Check keywords'}</button>}
          {gap?.error && <p className="meta">{gap.error}</p>}
          {gap && !gap.error && (
            <div className="keywords">
              <p className="meta">{gap.missing.length
                ? `${gap.missing.length} of ${gap.missing.length + gap.found.length} key terms from the job post aren’t in the resume.`
                : 'Every key term from the job post shows up in the resume.'}</p>
              {gap.missing.length > 0 && <div className="chips">{gap.missing.map((t) => <span key={t} className="chip miss">{t}</span>)}</div>}
              {gap.found.length > 0 && (
                <details><summary className="meta">Found {gap.found.length}</summary>
                  <div className="chips">{gap.found.map((t) => <span key={t} className="chip">{t}</span>)}</div>
                </details>
              )}
            </div>
          )}
        </>
      ) : isOwner ? <p className="meta">Add the job post and reviewers can judge fit. Peer also checks which of its keywords you’re missing.</p> : null}
    </section>
  );
}

export function CarryOver({ prev, isOwner, toast, onChange }) {
  if (!prev) return null;
  const open = prev.pins.filter((p) => !p.resolved);
  const rootOf = (pin) => prev.comments.find((c) => c.pin_id === pin.id && !c.parent_comment_id);

  async function markFixed(pin) {
    onChange({ ...prev, pins: prev.pins.map((p) => (p.id === pin.id ? { ...p, resolved: true } : p)) });
    try {
      await api(`/posts/${prev.post.id}/pins/${pin.id}`, { method: 'PATCH', body: { resolved: true } });
    } catch (e) {
      onChange(prev);
      toast(e.message);
    }
  }

  return (
    <details className="panel-section carry" open={open.length > 0}>
      <summary>
        <h3>From v{prev.post.version}</h3>
        <span className="meta">{open.length ? `${open.length} still open` : 'All fixed'}</span>
      </summary>
      {open.length === 0 && <p className="meta">Every comment on v{prev.post.version} is marked fixed.</p>}
      <ul className="carry-list">
        {open.map((pin) => (
          <li key={pin.id}>
            <div className="grow">
              <span className="meta">Page {pin.page + 1}{pin.tag ? ` · ${TAGS[pin.tag]}` : ''} · {rootOf(pin)?.author_name || 'Reviewer'}</span>
              <p>{rootOf(pin)?.text}</p>
            </div>
            {isOwner && <button type="button" className="btn quiet sm" onClick={() => markFixed(pin)}>Mark fixed</button>}
          </li>
        ))}
      </ul>
      <Link className="meta link-quiet" to={`/p/${prev.post.id}`}>Open v{prev.post.version}</Link>
    </details>
  );
}

export function Loading() { return <div className="center pad"><Spinner /></div>; }
