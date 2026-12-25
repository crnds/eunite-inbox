// Runs before the page paints, so a dark theme never flashes light. Classic script on purpose.
// Applies the agent's appearance choices (kept on this computer): theme (light, dark or the system's), list density, sidebar spacing, text size, high contrast, highlight colour, language.
(() => {
  const root = document.documentElement;
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const before = root.dataset.theme + root.dataset.contrast;
    root.dataset.switching = ''; // colours change at once (app.css)
    const theme = read('eunite-inbox-theme');
    const text = read('eunite-inbox-text');
    root.dataset.theme = theme === 'dark' || (theme === 'system' && systemDark.matches) ? 'dark' : 'light';
    root.dataset.contrast = read('eunite-inbox-contrast') === 'on' ? 'on' : 'off';
    const mark = read('eunite-inbox-mark');
    root.dataset.mark = ['orange', 'green', 'teal', 'blue', 'purple', 'pink'].includes(mark) ? mark : 'yellow';
    root.dataset.density = read('eunite-inbox-density') === 'comfortable' ? 'comfortable' : 'compact';
    root.dataset.layout = read('eunite-inbox-layout') === 'one' ? 'one' : 'two';
    root.dataset.sidebar = read('eunite-inbox-sidebar') === 'compact' ? 'compact' : 'tightest';
    root.dataset.text = ['xsmall', 'normal', 'large', 'larger'].includes(text) ? text : 'small';
    for (const [name, section] of [['groups', 'showGroups'], ['folders', 'showFolders'], ['tags', 'showTags']]) root.dataset[section] = read(`eunite-inbox-show-${name}`) === 'off' ? 'off' : 'on';
    root.dataset.support = read('eunite-inbox-support') === 'off' ? 'off' : 'on';
    if (document.body && before !== root.dataset.theme + root.dataset.contrast) void document.body.offsetHeight; // the new colours are taken over while nothing may fade
    delete root.dataset.switching;
    root.lang = read('eunite-inbox-lang') === 'th' ? 'th' : 'en'; // Thai fonts and line breaking from the first frame
  };
  apply();
  systemDark.addEventListener('change', apply);
  window.addEventListener('storage', apply);
  window.euniteAppearance = apply;
})();
