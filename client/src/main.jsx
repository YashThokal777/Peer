import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, ToastProvider, useAuth, useConnection } from './app-context.jsx';
import { Avatar } from './components/ui.jsx';
import Notifications from './components/Notifications.jsx';
import RoomsPage from './pages/RoomsPage.jsx';
import RoomPage from './pages/RoomPage.jsx';
import PostPage from './pages/PostPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import NewsPage from './pages/NewsPage.jsx';
import ReviewQueuePage from './pages/ReviewQueuePage.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import OAuthCallback from './pages/OAuthCallback.jsx';
import './styles.css';

// three.js is big; only people who open the landing page download it.
const Landing = lazy(() => import('./landing/Landing.jsx'));

function Header() {
  const { user, signOut } = useAuth();
  const connected = useConnection();
  const loc = useLocation();
  return (
    <header className="topbar">
      <Link to="/rooms" className="brand"><span className="brand-mark" aria-hidden="true" />Peer</Link>
      <nav><NavLink to="/rooms">Rooms</NavLink><NavLink to="/review">Review</NavLink><NavLink to="/news">News</NavLink></nav>
      <div className="topbar-right">
        {/* Quiet when healthy; only speak up when live updates are paused. */}
        {!connected && <span className="offline" role="status">Reconnecting… changes will sync when you’re back</span>}
        {user ? (
          <>
            <Notifications key={user.id} />
            <Link to={`/u/${user.id}`} className="me" aria-label={`Your profile, ${user.name}`}>
              <Avatar user={user} size={28} />
              <span className="me-name">{user.name}</span>
            </Link>
            <button className="btn quiet sm signout" onClick={signOut}>Sign out</button>
          </>
        ) : (
          <Link className="btn primary sm" to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`}>Sign in</Link>
        )}
      </div>
    </header>
  );
}

class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error(error, info); }
  render() {
    if (this.state.error) {
      return (
        <div className="empty-state">
          <h2>Something broke on this page</h2>
          <p className="muted">{String(this.state.error.message || this.state.error)}</p>
          <button className="btn primary" onClick={() => location.reload()}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  const { ready, user } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="boot"><span className="spinner" /></div>;
  // Signed-out visitors see the landing page at "/"; /welcome always shows it.
  const landing = loc.pathname === '/welcome' || (loc.pathname === '/' && !user);
  if (landing) {
    return (
      <ErrorBoundary key="landing">
        <Suspense fallback={<div className="boot dark"><span className="spinner" /></div>}><Landing /></Suspense>
      </ErrorBoundary>
    );
  }
  return (
    <>
      <Header />
      <main className={loc.pathname === '/news' ? 'full' : undefined}>
        <ErrorBoundary key={loc.pathname}>
          <Routes>
            <Route path="/" element={<Navigate to="/rooms" replace />} />
            <Route path="/rooms" element={<RoomsPage />} />
            <Route path="/r/:slug" element={<RoomPage />} />
            <Route path="/p/:id" element={<PostPage />} />
            <Route path="/news" element={<NewsPage />} />
            <Route path="/review" element={<ReviewQueuePage />} />
            <Route path="/u/:id" element={<ProfilePage />} />
            <Route path="/auth/:provider" element={<OAuthCallback />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="*" element={<Navigate to="/rooms" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
