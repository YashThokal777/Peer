// LinkedIn, Google or GitHub sends people back to the server, which redirects here with the
// result in the URL fragment (never sent to any server or written to logs).
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth, useToast } from '../app-context.jsx';
import { PROVIDER_LABEL, Spinner } from '../components/ui.jsx';

export default function OAuthCallback() {
  const { provider } = useParams();
  const label = PROVIDER_LABEL[provider] || 'that account';
  const { acceptToken } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [error, setError] = useState('');
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname); // drop the token from the address bar
    const next = params.get('next')?.startsWith('/') && !params.get('next').startsWith('//') ? params.get('next') : '/';
    if (params.get('error')) { setError(params.get('error')); return; }
    if (params.get('linked')) { toast(`${label} connected.`, 'ok'); nav(next, { replace: true }); return; }
    const token = params.get('token');
    if (!token) { setError('Sign-in didn’t finish. Try again.'); return; }
    acceptToken(token).then(() => nav(next, { replace: true })).catch(() => setError('Sign-in didn’t finish. Try again.'));
  }, []);

  if (!error) return <div className="center pad"><Spinner /></div>;
  return (
    <div className="empty-state">
      <h2>Couldn’t sign in with {label}</h2>
      <p className="muted">{error}</p>
      <Link className="btn primary" to="/login">Back to sign in</Link>
    </div>
  );
}
