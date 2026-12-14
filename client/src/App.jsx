import { Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from './hooks/useAuth';
import AuthScreen from './pages/AuthScreen';
import Tournaments from './pages/Tournaments';
import TournamentDetail from './pages/TournamentDetail';
import PredictionForm from './pages/PredictionForm';
import Predictions from './pages/Predictions';
import Leagues from './pages/Leagues';
import LeagueDetail from './pages/LeagueDetail';
import CreateLeague from './pages/CreateLeague';
import JoinLeague from './pages/JoinLeague';
import ScoringModal from './components/ScoringModal';
import Toast from './components/Toast';
import OfflineBanner from './components/OfflineBanner';
import Skeleton from './components/Skeleton';
import ScrollManager from './components/ScrollManager';
import PullToRefresh from './components/PullToRefresh';
import { useSheet } from './hooks/useSheet';
import { useState, useCallback, useEffect, useRef, lazy, Suspense } from 'react';
import { api, peek } from './utils/api';
import { pushState, enablePush, disablePush } from './utils/push';

// Loaded on demand: most players never open these, so they stay out of the first download.
const AdminPanel = lazy(() => import('./pages/AdminPanel'));
const Stats = lazy(() => import('./pages/Stats'));
const CircuitBrowser = lazy(() => import('./pages/CircuitBrowser'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
const Standings = lazy(() => import('./pages/Standings'));
const Profile = lazy(() => import('./pages/Profile'));
const ChangePin = lazy(() => import('./pages/ChangePin'));

const ONBOARDED_KEY = 'courtcall_onboarded';
const knownOnboarded = (userId) => {
  try { return window.localStorage.getItem(ONBOARDED_KEY) === userId; } catch { return false; }
};

export default function App() {
  const { user, checking, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [toast, setToast] = useState(null);
  const [showScoring, setShowScoring] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const closeMenu = useCallback(() => setShowUserMenu(false), []);
  useSheet(showUserMenu, closeMenu);
  // Bumped to redraw the current screen with fresh data (pull to refresh, or
  // coming back to the app after a while: a Home Screen app can sit open for days).
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => new Promise(resolve => {
    setRefreshKey(k => k + 1);
    setTimeout(resolve, 300);
  }), []);
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60_000) setRefreshKey(k => k + 1);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  const [push, setPush] = useState(null);
  useEffect(() => { if (showUserMenu) pushState().then(setPush).catch(() => setPush('unsupported')); }, [showUserMenu]);
  const togglePush = async () => {
    try {
      const next = push === 'on' ? await disablePush() : await enablePush();
      setPush(next);
      showToast(next === 'on' ? 'Notifications on 🔔' : next === 'blocked' ? 'Notifications are blocked in your browser settings' : 'Notifications off');
    } catch { showToast("Couldn't change notifications"); }
  };
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  // Someone who has already joined a circuit on this device doesn't wait for the check.
  const [checkingOnboarding, setCheckingOnboarding] = useState(() => !(user && knownOnboarded(user.id)));
  const toastTimer = useRef(null);

  const showToast = useCallback((msg) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(null), 2500);
  }, []);

  // Check if user needs onboarding (no circuits joined)
  const userId = user?.id;
  useEffect(() => {
    if (!userId) { setCheckingOnboarding(false); setNeedsOnboarding(false); return; }
    if (!knownOnboarded(userId) && !peek(`/circuits/user/${userId}`)) setCheckingOnboarding(true);
    api.getUserCircuits(userId)
      .then(circuits => {
        const needs = !circuits || circuits.length === 0;
        try {
          if (needs) window.localStorage.removeItem(ONBOARDED_KEY);
          else window.localStorage.setItem(ONBOARDED_KEY, userId);
        } catch { /* private mode */ }
        setNeedsOnboarding(needs);
        setCheckingOnboarding(false);
      })
      .catch(() => setCheckingOnboarding(false));
  }, [userId]);

  if (!user) return checking ? <div aria-busy="true" style={{ minHeight: '100dvh' }} /> : <AuthScreen />;
  if (user.must_change_pin) return <Suspense fallback={null}><ChangePin forced /></Suspense>;
  if (checkingOnboarding) return <div style={{ maxWidth: 480, margin: '0 auto', padding: '84px 20px 0' }}><Skeleton rows={4} /></div>;
  if (needsOnboarding) return (
    <Suspense fallback={null}>
      <Onboarding onComplete={() => {
        try { window.localStorage.setItem(ONBOARDED_KEY, user.id); } catch { /* private mode */ }
        setNeedsOnboarding(false);
      }} />
    </Suspense>
  );

  // The Admin Panel is opened from the account menu, so no tab lights up there.
  const tab = location.pathname.startsWith('/circuits') ? 'circuits'
    : location.pathname.startsWith('/admin') ? null
    : location.pathname.startsWith('/stats') ? 'stats'
    : location.pathname.startsWith('/leagues') ? 'leagues'
    : location.pathname.startsWith('/predictions') ? 'predictions'
    : 'tournaments';

  const showNav = ['/', '/predictions', '/leagues', '/stats', '/circuits', '/admin'].includes(location.pathname);
  // Screens that only show data can be redrawn safely; forms keep what you've typed.
  const path = location.pathname;
  const refreshable = path !== '/admin' && (showNav || /^\/(tournament|u)\//.test(path)
    || /^\/leagues\/(?!create$|join$)[^/]+$/.test(path) || /^\/circuits\/[^/]+\/standings$/.test(path));

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100dvh', position: 'relative' }}>
      {/* Ambient glow */}
      <div style={{ position: 'fixed', top: -200, right: -150, width: 400, height: 400, background: 'radial-gradient(circle, var(--accent-glow2), transparent 70%)', pointerEvents: 'none', zIndex: 0 }} />
      <div style={{ position: 'fixed', bottom: -200, left: -150, width: 350, height: 350, background: 'radial-gradient(circle, rgba(77,163,255,0.04), transparent 70%)', pointerEvents: 'none', zIndex: 0 }} />

      <ScrollManager />
      <PullToRefresh onRefresh={refresh} enabled={refreshable} />
      {/* Installed on an iPhone, the page runs under the status bar; keep scrolled text from showing behind the clock. */}
      <div aria-hidden="true" style={{
        position: 'fixed', top: 0, left: 0, right: 0, height: 'var(--safe-top)', zIndex: 30,
        background: 'rgba(8,11,16,0.92)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
      }} />

      <header style={{ padding: 'calc(10px + var(--safe-top)) calc(20px + var(--safe-right)) 10px calc(20px + var(--safe-left))', position: 'relative', zIndex: 2 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <button type="button" title="Go to draws" onClick={() => navigate('/')} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', background: 'none', border: 'none', padding: '4px 0', textAlign: 'left' }}>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, boxShadow: '0 2px 12px var(--accent-glow)' }}>
              🎾
            </div>
            <div>
              <h1 className="gradient-text" style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.5px', lineHeight: 1 }}>
                CourtCall
              </h1>
              <p style={{ fontSize: 9, color: 'var(--text-dim)', letterSpacing: '1.5px', textTransform: 'uppercase', marginTop: 2 }}>
                Tennis Predictions
              </p>
            </div>
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button onClick={() => setShowScoring(true)} aria-label="How scoring works" style={{
              background: 'none', border: 'none', width: 44, height: 44, padding: 0, cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <span aria-hidden="true" style={{
                width: 32, height: 32, borderRadius: 16, border: '1px solid var(--border-light)', background: 'var(--bg-raised)',
                color: 'var(--text-muted)', fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>?</span>
            </button>
            <div style={{ position: 'relative' }}>
              <button onClick={() => setShowUserMenu(!showUserMenu)} aria-label={`${user.display_name}, account menu`} aria-haspopup="menu" aria-expanded={showUserMenu} style={{
                background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12,
                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px 0 12px', minHeight: 44, maxWidth: 160,
                transition: 'all 0.2s',
              }}>
                <span style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.display_name}</span>
                <span style={{ fontSize: 18, lineHeight: 1 }}>{user.avatar || '🎾'}</span>
              </button>
              {!!showUserMenu && <>
                  <div onClick={() => setShowUserMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 20 }} />
                  <div className="fade-in-scale" role="menu" style={{
                    position: 'absolute', top: '100%', right: 0, marginTop: 6,
                    background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14,
                    padding: 6, minWidth: 220, zIndex: 21,
                    boxShadow: '0 12px 40px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.03)',
                  }}>
                    <button role="menuitem" onClick={() => { setShowUserMenu(false); navigate(`/u/${user.username}`); }} style={{
                      width: '100%', padding: '10px 12px', minHeight: 44, background: 'none', border: 'none',
                      color: 'var(--text-muted)', fontSize: 13, fontWeight: 500, cursor: 'pointer', textAlign: 'left', borderRadius: 10,
                    }}>
                      👤 My profile
                    </button>
                    <button role="menuitem" onClick={() => { setShowUserMenu(false); navigate('/account/pin'); }} style={{
                      width: '100%', padding: '10px 12px', minHeight: 44, background: 'none', border: 'none',
                      color: 'var(--text-muted)', fontSize: 13, fontWeight: 500, cursor: 'pointer', textAlign: 'left', borderRadius: 10,
                    }}>
                      🔑 Change PIN
                    </button>
                    <div style={{ height: 1, background: 'var(--border)', margin: '2px 8px' }} />
                    {!!user.is_admin && (<>
                    <button role="menuitem" onClick={() => { setShowUserMenu(false); navigate('/admin'); }} style={{
                      width: '100%', padding: '10px 12px', minHeight: 44, background: 'none', border: 'none',
                      color: 'var(--text-muted)', fontSize: 13, fontWeight: 500, cursor: 'pointer',
                      textAlign: 'left', borderRadius: 10, transition: 'background 0.15s',
                    }}>
                      ⚙️ Admin Panel
                    </button>
                    <div style={{ height: 1, background: 'var(--border)', margin: '2px 8px' }} />
                    </>)}
                    {!!push && push !== 'unsupported' && <>
                        <button role="menuitem" onClick={push === 'needs-install' ? undefined : togglePush} disabled={push === 'needs-install'} style={{
                          width: '100%', padding: '10px 12px', minHeight: 44, background: 'none', border: 'none',
                          color: 'var(--text-muted)', fontSize: 13, fontWeight: 500, cursor: 'pointer',
                          textAlign: 'left', borderRadius: 10,
                        }}>
                          🔔 Notifications: {push === 'on' ? 'On' : push === 'blocked' ? 'Blocked' : push === 'needs-install' ? 'Add to Home Screen first' : 'Off'}
                        </button>
                        <div style={{ height: 1, background: 'var(--border)', margin: '2px 8px' }} />
                      </>}
                    <button role="menuitem" onClick={() => { setShowUserMenu(false); logout(); }} style={{
                      width: '100%', padding: '10px 12px', minHeight: 44, background: 'none', border: 'none',
                      color: 'var(--red)', fontSize: 13, fontWeight: 500, cursor: 'pointer',
                      textAlign: 'left', borderRadius: 10, transition: 'background 0.15s',
                    }}>
                      Sign Out
                    </button>
                  </div>
                </>}
            </div>
          </div>
        </div>
      </header>

      <main style={{ padding: `0 calc(20px + var(--safe-right)) calc(${showNav ? 100 : 28}px + var(--safe-bottom)) calc(20px + var(--safe-left))`, position: 'relative', zIndex: 1 }}>
        <OfflineBanner />
        <Suspense fallback={<Skeleton rows={3} />}>
        <Routes key={refreshable ? `r${refreshKey}` : 'form'}>
          <Route path="/" element={<Tournaments />} />
          <Route path="/tournament/:id" element={<TournamentDetail showToast={showToast} />} />
          <Route path="/predict/:tournamentId/:matchId" element={<PredictionForm showToast={showToast} />} />
          <Route path="/predictions" element={<Predictions />} />
          <Route path="/leagues" element={<Leagues />} />
          <Route path="/leagues/create" element={<CreateLeague showToast={showToast} />} />
          <Route path="/leagues/join" element={<JoinLeague showToast={showToast} />} />
          <Route path="/leagues/:id" element={<LeagueDetail />} />
          <Route path="/admin" element={<AdminPanel showToast={showToast} />} />
          <Route path="/stats" element={<Stats />} />
          <Route path="/circuits" element={<CircuitBrowser />} />
          <Route path="/circuits/:slug/standings" element={<Standings />} />
          <Route path="/u/:username" element={<Profile />} />
          <Route path="/account/pin" element={<ChangePin showToast={showToast} />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
      </main>

      {!!showNav && (
        <nav style={{
          position: 'fixed', bottom: 0, left: '50%', transform: 'translateX(-50%)',
          width: '100%', maxWidth: 480,
          background: 'rgba(8,11,16,0.88)', backdropFilter: 'blur(24px) saturate(180%)',
          WebkitBackdropFilter: 'blur(24px) saturate(180%)',
          borderTop: '1px solid rgba(28,37,53,0.6)', display: 'flex', zIndex: 10,
          padding: '4px calc(4px + var(--safe-right)) max(6px, var(--safe-bottom)) calc(4px + var(--safe-left))',
        }} aria-label="Main">
          {[
            { id: 'tournaments', path: '/', icon: '📅', label: 'Draws' },
            { id: 'predictions', path: '/predictions', icon: '🎯', label: 'Picks' },
            { id: 'leagues', path: '/leagues', icon: '🏆', label: 'Leagues' },
            { id: 'stats', path: '/stats', icon: '📊', label: 'Stats' },
            { id: 'circuits', path: '/circuits', icon: '🌍', label: 'Circuits' },
          ].map(t => {
            const active = tab === t.id;
            return (
              <button key={t.id} onClick={() => navigate(t.path)} aria-current={active ? 'page' : undefined} style={{
                flex: 1, minHeight: 50, background: active ? 'var(--accent-glow)' : 'none',
                border: 'none', borderRadius: 12,
                padding: '8px 0 5px', cursor: 'pointer',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                color: active ? 'var(--accent)' : 'var(--text-dim)', transition: 'all 0.2s',
              }}>
                <span aria-hidden="true" style={{ fontSize: 19, filter: active ? 'none' : 'grayscale(0.8) opacity(0.5)' }}>{t.icon}</span>
                <span style={{ fontSize: 10, fontWeight: active ? 700 : 500, letterSpacing: '0.2px' }}>{t.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {!!showScoring && <ScoringModal onClose={() => setShowScoring(false)} />}
      {!!toast && <Toast message={toast} />}
    </div>
  );
}

function NotFound() {
  const navigate = useNavigate();
  return (
    <div style={{ textAlign: 'center', padding: '60px 20px' }}>
      <div aria-hidden="true" style={{ fontSize: 44, marginBottom: 12 }}>🎾</div>
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Out of bounds</h2>
      <p style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 24 }}>That page doesn't exist, or the link is out of date.</p>
      <button onClick={() => navigate('/', { replace: true })} style={{
        padding: '12px 24px', minHeight: 44, borderRadius: 12, border: 'none', cursor: 'pointer',
        background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))', color: 'var(--bg)', fontSize: 14, fontWeight: 700,
      }}>Go to draws</button>
    </div>
  );
}
