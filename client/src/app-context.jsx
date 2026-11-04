import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, getSocket, getToken, reconnectSocket, setToken } from './lib.js';

// ---------- auth ----------
const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api('/auth/me').then((d) => setUser(d.user)).catch(() => setToken(null)).finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const onLogout = () => setUser(null);
    window.addEventListener('peer:logout', onLogout);
    return () => window.removeEventListener('peer:logout', onLogout);
  }, []);

  const signIn = useCallback(async (mode, fields) => {
    const d = await api(`/auth/${mode}`, { method: 'POST', body: fields });
    setToken(d.token);
    setUser(d.user);
    reconnectSocket();
  }, []);

  // Used after LinkedIn, Google or GitHub sign-in (token in hand).
  const acceptToken = useCallback(async (token) => {
    setToken(token);
    const d = await api('/auth/me');
    setUser(d.user);
    reconnectSocket();
  }, []);

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
    reconnectSocket();
  }, []);

  const value = useMemo(() => ({ user, ready, signIn, signOut, setUser, acceptToken }), [user, ready, signIn, signOut, acceptToken]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);

// ---------- toasts ----------
const ToastCtx = createContext(() => {});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const id = useRef(0);
  const push = useCallback((message, kind = 'error') => {
    const t = { id: ++id.current, message, kind };
    setToasts((xs) => [...xs.slice(-3), t]);
    setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== t.id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.message}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------- socket connection status ----------
export function useConnection() {
  const socket = getSocket();
  const [connected, setConnected] = useState(socket.connected);
  useEffect(() => {
    const on = () => setConnected(true);
    const off = () => setConnected(false);
    socket.on('connect', on);
    socket.on('disconnect', off);
    socket.io.on('reconnect_attempt', off);
    return () => { socket.off('connect', on); socket.off('disconnect', off); socket.io.off('reconnect_attempt', off); };
  }, [socket]);
  return connected;
}
