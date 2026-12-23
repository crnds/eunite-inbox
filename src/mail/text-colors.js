// The colours a message's text and its background can have. This is the only list: the page gets it with the session
// (GET /api/session), and cleanMessage() lets through exactly these backgrounds. Agents choose from it, never a code, and
// pair text and background as they like. The shades are the same in both themes: a message is written, and read, on white paper.
// Pale and medium go with black (or the default) text, dark and very dark ("deep") with white: each such pair is 4.5:1 or more
// (test/unit/contrast.test.js). Dark ones of the app's eight colours are its high-contrast shades (--tag-* in app.css).
const NAMES = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']; // the columns of the menu
const SHADES = { // its rows
  pale: ['#e2e8f0', '#fee2e2', '#ffedd5', '#fef3c7', '#dcfce7', '#ccfbf1', '#dbeafe', '#e6e2ff', '#fce7f3'],
  medium: ['#b6c2d1', '#fca5a5', '#fdba74', '#fde047', '#86efac', '#5eead4', '#93c5fd', '#c4b5fd', '#f9a8d4'],
  dark: ['#4a586b', '#b3122f', '#a84a00', '#7a5c00', '#0b6b33', '#086570', '#0052a8', '#3d25d6', '#a81c66'],
  deep: ['#1f2a36', '#6b0f1f', '#5f2a00', '#463500', '#07401f', '#053d44', '#06305f', '#241685', '#630f3c'],
};
const grid = Object.fromEntries(Object.entries(SHADES).flatMap(([shade, colors]) => colors.map((hex, i) => [`${NAMES[i]}-${shade}`, hex])));
// White is no background: that is "No background", the paper itself.
export const TEXT_COLORS = { text: { black: '#000000', white: '#ffffff', ...grid }, background: { black: '#000000', ...grid } };
