// Suggests people while an agent types in To, Cc or Bcc. They come from the mail already in the app.
import { h, api } from './util.js';
import { t } from './i18n.js';

/** Adds a suggestion list under a recipient field. The field's wrapper must be position: relative. */
export function suggestRecipients(input) {
  const box = h('ul', { class: 'suggest', role: 'listbox', hidden: true, 'aria-label': t('Suggested people') });
  input.after(box);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-autocomplete', 'list');
  let items = [];
  let active = -1;
  let ticket = 0;
  let timer = 0;

  const part = () => {
    const at = Math.max(input.value.lastIndexOf(','), input.value.lastIndexOf(';'));
    return { head: input.value.slice(0, at + 1), text: input.value.slice(at + 1).trim() };
  };
  const close = () => { items = []; active = -1; box.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const draw = () => {
    box.replaceChildren(...items.map((p, i) => h('li', {
      role: 'option', id: `${input.id}-option-${i}`, 'aria-selected': String(i === active),
      onmousedown: (e) => { e.preventDefault(); pick(p); },
    }, p.name && h('span', { class: 'suggest-name' }, p.name), h('span', { class: 'suggest-address' }, p.address))));
    box.hidden = !items.length;
    input.setAttribute('aria-expanded', String(items.length > 0));
    if (active >= 0) input.setAttribute('aria-activedescendant', `${input.id}-option-${active}`);
  };
  function pick(person) {
    const { head } = part();
    input.value = `${head}${head && !head.endsWith(' ') ? ' ' : ''}${person.address}, `;
    close();
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const { text } = part();
    if (text.length < 2) { ++ticket; close(); return; }
    timer = setTimeout(async () => {
      const mine = ++ticket;
      try {
        const found = (await api('GET', `contacts?q=${encodeURIComponent(text)}`)).items;
        if (mine !== ticket) return;
        items = found;
        active = found.length ? 0 : -1;
        draw();
      } catch { close(); }
    }, 150);
  });
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      draw();
    } else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) { e.preventDefault(); pick(items[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } // only the list, not the window around it
  });
  input.addEventListener('blur', () => { ++ticket; close(); });
}
