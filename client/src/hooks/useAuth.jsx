import { createContext, useContext, useState, useEffect, useCallback } from 'react';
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
  useEffect(() => {
    if (!user) return;
    api.me().then(me => setUser(prev => (prev ? { ...prev, ...me } : prev))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onSignedOut = () => setUser(null);
    window.addEventListener('courtcall:signed-out', onSignedOut);
    return () => window.removeEventListener('courtcall:signed-out', onSignedOut);
  }, []);

  const login = useCallback((userData) => setUser(userData), []);
  const logout = useCallback(() => {
    api.logout().catch(() => {});
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
