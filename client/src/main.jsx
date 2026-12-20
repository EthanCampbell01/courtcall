import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './hooks/useAuth';
import ErrorBoundary from './components/ErrorBoundary';
import App from './App';
// Fonts ship with the app: no request to Google, no render-blocking @import.
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './fonts.css';
import '@fontsource/kalam/latin-700.css';
import './styles.css';
import { applyTheme } from './utils/theme';

applyTheme();

// Pages of their own, without the app's header and tab bar: the clubhouse TV board
// (no sign-in) and the printable league poster (prints only the sheet).
const TvBoard = lazy(() => import('./pages/TvBoard'));
const LeaguePoster = lazy(() => import('./pages/LeaguePoster'));
const path = window.location.pathname;
const Standalone = path.startsWith('/tv/') ? TvBoard
  : /^\/leagues\/[^/]+\/poster\/?$/.test(path) ? LeaguePoster : null;

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      {Standalone ? (
        <Suspense fallback={null}><Standalone /></Suspense>
      ) : (
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      )}
    </ErrorBoundary>
  </React.StrictMode>
);
