import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../app-context.jsx';

export default function LoginPage() {
  const { user, signIn } = useAuth();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [mode, setMode] = useState('login');
  const [fields, setFields] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const next = params.get('next') || '/';

  if (user) return <Navigate to={next} replace />;

  const set = (k) => (e) => setFields((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(mode, mode === 'login' ? { email: fields.email, password: fields.password } : fields);
      nav(next, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <form className="surface auth-card" onSubmit={submit}>
        <h1>{mode === 'login' ? 'Welcome back' : 'Join Peer'}</h1>
        <p>{mode === 'login' ? 'Sign in to post in rooms and comment on resumes and decks.' : 'Get comments pinned to the exact line of your resume or deck.'}</p>
        {mode === 'register' && (
          <label className="field"><span>Name</span><input value={fields.name} onChange={set('name')} required maxLength={60} autoComplete="name" /></label>
        )}
        <label className="field"><span>Email</span><input type="email" value={fields.email} onChange={set('email')} required autoComplete="email" /></label>
        <label className="field"><span>Password</span>
          <input type="password" value={fields.password} onChange={set('password')} required minLength={mode === 'register' ? 8 : 1}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          {mode === 'register' && <small>At least 8 characters</small>}
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <p className="switch">
          {mode === 'login' ? 'New to Peer? ' : 'Already have an account? '}
          <button type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
            {mode === 'login' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
        {import.meta.env.DEV && (
          <p className="hint">Local demo accounts are listed in <code>server/src/seed.js</code>. Sign in as each in two browser windows to try live collaboration.</p>
        )}
      </form>
    </div>
  );
}
