/** Light / dark appearance — stored per browser and applied to <html data-theme>. */
const KEY = 'abasyn_theme';

export function getTheme() {
  const t = localStorage.getItem(KEY);
  return t === 'dark' ? 'dark' : 'light';
}

export function applyTheme(t) {
  const theme = t === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b1512' : '#0f3d2e');
  return theme;
}

export function setTheme(t) {
  const theme = applyTheme(t);
  localStorage.setItem(KEY, theme);
  window.dispatchEvent(new CustomEvent('abasyn:theme', { detail: theme }));
  return theme;
}
