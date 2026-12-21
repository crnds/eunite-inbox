// Runs before the page paints, so a dark theme never flashes light. Classic script on purpose.
// Applies the agent's appearance choices (kept on this computer): theme (light, dark or the system's), list density, sidebar spacing, text size, language.
(() => {
  const root = document.documentElement;
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const theme = read('eunite-inbox-theme');
    const text = read('eunite-inbox-text');
    root.dataset.theme = theme === 'dark' || (theme === 'system' && systemDark.matches) ? 'dark' : 'light';
    root.dataset.density = read('eunite-inbox-density') === 'compact' ? 'compact' : 'comfortable';
    root.dataset.layout = read('eunite-inbox-layout') === 'one' ? 'one' : 'two';
    root.dataset.sidebar = read('eunite-inbox-sidebar') === 'tightest' ? 'tightest' : 'compact';
    root.dataset.text = ['xsmall', 'small', 'large', 'larger'].includes(text) ? text : 'normal';
    root.lang = read('eunite-inbox-lang') === 'th' ? 'th' : 'en'; // Thai fonts and line breaking from the first frame
  };
  apply();
  systemDark.addEventListener('change', apply);
  window.addEventListener('storage', apply);
  window.euniteAppearance = apply;
})();
