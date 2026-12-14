import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../utils/api';

const AuthContext = createContext(null);
const STORAGE_KEY = 'courtcall_user';

// The session itself lives in an httpOnly cookie the page can't read.
// localStorage only caches the public profile so the app paints instantly.
export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });

  useEffect(() => {
    try {
      if (user) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch { /* private mode */ }
  }, [user]);

  // Confirm the cached profile still has a live session (and refresh admin status).
  // With nothing cached (a new device, or an iPhone Home Screen app, which
  // starts with Safari's cookies but not its storage) ask the server whether
  // there's already a session before showing the sign-in screen.
  const [checking, setChecking] = useState(() => !user);
  useEffect(() => {
    if (user) {
      api.me().then(me => setUser(prev => (prev ? { ...prev, ...me } : prev))).catch(() => {});
      return;
    }
    api.session().then(({ user: me }) => { if (me) setUser(me); }).catch(() => {}).finally(() => setChecking(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onSignedOut = () => setUser(null);
    const onMustChange = () => setUser(prev => (prev ? { ...prev, must_change_pin: true } : prev));
    window.addEventListener('courtcall:signed-out', onSignedOut);
    window.addEventListener('courtcall:must-change-pin', onMustChange);
    return () => {
      window.removeEventListener('courtcall:signed-out', onSignedOut);
      window.removeEventListener('courtcall:must-change-pin', onMustChange);
    };
  }, []);

  // The PIN just used to sign in, kept in memory only: after signing in with a
  // one-time PIN, choosing a new one doesn't make you type the old one again.
  const lastPin = useRef(null);

  const login = useCallback((userData, pin) => {
    setChecking(false);
    if (pin) lastPin.current = pin;
    if (userData && !userData.must_change_pin) lastPin.current = null;
    setUser(userData);
  }, []);
  const logout = useCallback(() => {
    lastPin.current = null;
    api.logout().catch(() => {});
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, checking, login, logout, lastPin: lastPin.current }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
