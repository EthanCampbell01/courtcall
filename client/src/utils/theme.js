// The app's look: 'scoreboard' (the painted club board, default) or 'drawsheet'
// (the draw on the clubhouse noticeboard). Remembered per device.
export const THEMES = {
  scoreboard: { label: 'Scoreboard', bar: '#133D2C' },
  drawsheet: { label: 'Draw sheet', bar: '#FFFFFF' },
};
const KEY = 'courtcall_theme';

export function currentTheme() {
  try {
    const t = localStorage.getItem(KEY);
    if (t && THEMES[t]) return t;
  } catch { /* private mode: use the default */ }
  return 'scoreboard';
}

export function applyTheme(theme = currentTheme()) {
  const t = THEMES[theme] ? theme : 'scoreboard';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEMES[t].bar);
  // The iPhone status bar reads dark text on the paper look, light on the board.
  document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
    ?.setAttribute('content', t === 'drawsheet' ? 'default' : 'black-translucent');
  return t;
}

export function setTheme(theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* not remembered, still applied */ }
  return applyTheme(theme);
}
