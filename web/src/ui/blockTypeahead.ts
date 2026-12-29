// Block-name suggestions under a text field: the best matches from every block in the game (and
// the open world) while you type. Up / Down move, Enter, Tab or a click picks, Esc closes.

import { labelOf, shortId, suggestBlocks } from '../world/blockList';
import { blockInfo } from '../world/blocks';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** `input` must be inside a positioned element; the list goes after it. Picking puts the block's id in the field. */
export function blockTypeahead(input: HTMLInputElement, worldBlocks: () => string[]): void {
  const list = document.createElement('div');
  list.className = 'block-list';
  list.id = `${input.name}-list`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Matching blocks');
  list.hidden = true;
  input.after(list);
  for (const [k, v] of [['role', 'combobox'], ['aria-autocomplete', 'list'], ['aria-controls', list.id], ['aria-expanded', 'false']]) input.setAttribute(k, v);

  let names: string[] = [], index = 0;
  const show = (next: string[]) => {
    names = next;
    index = 0;
    list.innerHTML = names.map((n, i) => {
      const mod = n.startsWith('minecraft:') ? '' : n.slice(0, n.indexOf(':'));
      return `<div role="option" id="${list.id}-${i}" data-i="${i}"><i style="background: rgb(${blockInfo(n).color.join(' ')})"></i><span>${esc(labelOf(n))}</span>${mod ? `<small>${esc(mod)}</small>` : ''}</div>`;
    }).join('');
    list.hidden = !names.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    mark();
  };
  const mark = () => {
    [...list.children].forEach((el, i) => el.setAttribute('aria-selected', String(i === index)));
    if (names.length) input.setAttribute('aria-activedescendant', `${list.id}-${index}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const pick = (i: number) => { input.value = shortId(names[i]); show([]); };

  input.addEventListener('input', () => show(suggestBlocks(input.value, worldBlocks())));
  input.addEventListener('blur', () => show([]));
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') index = (index + 1) % names.length;
    else if (e.key === 'ArrowUp') index = (index + names.length - 1) % names.length;
    else if (e.key === 'Enter' || e.key === 'Tab') pick(index);
    else if (e.key === 'Escape') show([]);
    else return;
    e.preventDefault();
    e.stopPropagation();
    mark();
  });
  // Before the field loses focus, which would close the list.
  list.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (el) pick(Number(el.dataset.i));
  });
}
