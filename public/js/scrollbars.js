// The scrollbar thumb is drawn only while its pane scrolls (app.css). A stylesheet cannot tell that, so the pane is marked.
const LINGER_MS = 900;
const timers = new WeakMap();

document.addEventListener('scroll', (event) => {
  const pane = event.target === document ? document.documentElement : event.target;
  pane.setAttribute('data-scrolling', '');
  clearTimeout(timers.get(pane));
  timers.set(pane, setTimeout(() => pane.removeAttribute('data-scrolling'), LINGER_MS));
}, { capture: true, passive: true }); // scroll does not bubble: caught on the way down
