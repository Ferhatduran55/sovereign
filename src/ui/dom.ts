/** Tiny typed DOM helpers shared by all UI modules. */
export type Child = Node | string | number | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(typeof c === 'number' ? String(c) : c);
  return e;
}
export const div = (cls = '', ...children: Child[]): HTMLDivElement => el('div', cls, ...children);
export const span = (cls = '', ...children: Child[]): HTMLSpanElement => el('span', cls, ...children);

export function clear(e: HTMLElement): void {
  while (e.firstChild) e.removeChild(e.firstChild);
}

export function button(label: Child, onClick: (e: MouseEvent) => void, cls = 'btn', title?: string): HTMLButtonElement {
  const b = el('button', cls, label);
  b.type = 'button';
  if (title) b.title = title;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}

export function bar(frac: number, cls = ''): HTMLElement {
  const i = el('i');
  i.style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
  return el('div', `bar ${cls}`, i);
}

export function field(label: string, input: HTMLElement): HTMLElement {
  return el('label', 'field', span('field-label', label), input);
}

export function slider(min: number, max: number, step: number, value: number, onInput: (v: number) => void, fmt?: (v: number) => string): HTMLElement {
  const wrap = div('slider');
  const input = el('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const out = span('slider-val', fmt ? fmt(value) : String(value));
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt ? fmt(v) : String(v);
    onInput(v);
  });
  wrap.append(input, out);
  return wrap;
}

export function select<T extends string>(options: { value: T; label: string }[], value: T, onChange: (v: T) => void): HTMLSelectElement {
  const s = el('select');
  for (const o of options) {
    const opt = el('option', '', o.label);
    opt.value = o.value;
    if (o.value === value) opt.selected = true;
    s.append(opt);
  }
  s.addEventListener('change', () => onChange(s.value as T));
  return s;
}

export function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', 'check', input, span('', label));
}

export function textInput(value: string, onInput: (v: string) => void, maxLen = 32): HTMLInputElement {
  const i = el('input', 'text');
  i.type = 'text';
  i.value = value;
  i.maxLength = maxLen;
  i.addEventListener('input', () => onInput(i.value));
  return i;
}

export function hex(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}

export function pct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

/**
 * Returns a predicate that is true while the user is mid-interaction with `root`
 * (pointer pressed, dragging, scrolling or typing) so periodic re-renders never swallow clicks.
 */
export function interactionGuard(root: HTMLElement): () => boolean {
  let until = 0;
  root.addEventListener('pointerdown', () => { until = performance.now() + 700; }, true);
  root.addEventListener('wheel', () => { until = performance.now() + 400; }, { passive: true, capture: true });
  root.addEventListener('dragstart', () => { until = Number.POSITIVE_INFINITY; }, true);
  root.addEventListener('dragend', () => { until = performance.now() + 250; }, true);
  root.addEventListener('drop', () => { until = performance.now() + 250; }, true);
  return () => {
    if (performance.now() < until) return true;
    const a = document.activeElement;
    return !!a && root.contains(a) && (a.tagName === 'SELECT' || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
  };
}
