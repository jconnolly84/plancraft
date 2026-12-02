// Small helpers shared by the whole app.

type Attrs = Record<string, any>;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: any[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
export const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

export function toast(msg: string, kind: 'info' | 'error' = 'info', ms = 5000) {
  const t = h('div', { class: `toast ${kind === 'error' ? 'error' : ''}`, role: kind === 'error' ? 'alert' : 'status' }, msg);
  const box = $('#toasts');
  box.append(t);
  while (box.children.length > 3) box.firstElementChild!.remove();
  setTimeout(() => t.remove(), kind === 'error' ? ms * 1.6 : ms);
}

let n = 1;
export const newId = () => `o${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function download(blob: Blob, name: string) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export const safeName = (s: string) => (s || 'my-plan').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'my-plan';
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const tick = () => new Promise(r => setTimeout(r, 0));

// ---- icons (simple line drawings) ----
const ic = (d: string, fill = false) => `<svg viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONS: Record<string, string> = {
  select: ic('<path d="M5 3l14 8-6 2-3 6z"/>'),
  hand: ic('<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.6 0-4.1-1.3-5.5-3.4L3.8 13.8a1.5 1.5 0 0 1 2.4-1.8L8 14"/>'),
  picture: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'),
  frame: ic('<rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="3 2.5"/><path d="M12 9v6M9 12h6"/>'),
  text: ic('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'),
  note: ic('<path d="M4 4h16v11l-5 5H4z"/><path d="M15 20v-5h5"/>'),
  label: ic('<rect x="11" y="3" width="10" height="7" rx="1.5"/><path d="M11 9 6 16"/><circle cx="5" cy="18" r="2"/>'),
  marker: ic('<circle cx="12" cy="12" r="8"/><path d="M11 9h1.5v6"/>'),
  rect: ic('<rect x="3.5" y="5.5" width="17" height="13" rx="1"/>'),
  round: ic('<rect x="3.5" y="5.5" width="17" height="13" rx="4.5"/>'),
  circle: ic('<circle cx="12" cy="12" r="8.5"/>'),
  diamond: ic('<path d="M12 3l9 9-9 9-9-9z"/>'),
  triangle: ic('<path d="M12 4l9 16H3z"/>'),
  line: ic('<path d="M4 20 20 4"/>'),
  arrow: ic('<path d="M4 20 20 4M11 4h9v9"/>'),
  arrow2: ic('<path d="M5 19 19 5M12 5h7v7M5 12v7h7"/>'),
  connect: ic('<rect x="2.5" y="3" width="7" height="6" rx="1.5"/><rect x="14.5" y="15" width="7" height="6" rx="1.5"/><path d="M9.5 6c5 0 3 12 5 12"/>'),
  mind: ic('<circle cx="12" cy="12" r="3"/><circle cx="4" cy="5" r="2"/><circle cx="20" cy="5" r="2"/><circle cx="4" cy="19" r="2"/><circle cx="20" cy="19" r="2"/><path d="m6 6.5 3.7 3.5M18 6.5 14.3 10M6 17.5l3.7-3.5M18 17.5 14.3 14"/>'),
  swatch: ic('<circle cx="7" cy="12" r="3.2"/><circle cx="12" cy="7" r="3.2"/><circle cx="17" cy="12" r="3.2"/><circle cx="12" cy="17" r="3.2"/>'),
  undo: ic('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  redo: ic('<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>'),
  zin: ic('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>'),
  zout: ic('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6"/>'),
  zfit: ic('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  del: ic('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  dup: ic('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>'),
  front: ic('<rect x="8" y="8" width="12" height="12" rx="1.5" fill="currentColor"/><path d="M4 16V4h12"/>'),
  back: ic('<rect x="4" y="4" width="12" height="12" rx="1.5"/><path d="M8 20h12V8" /><rect x="8" y="8" width="8" height="8" fill="currentColor" stroke="none" opacity=".35"/>'),
  lock: ic('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: ic('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>'),
  plus: ic('<path d="M12 5v14M5 12h14"/>'),
  branch: ic('<circle cx="6" cy="12" r="3"/><circle cx="19" cy="6" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M9 11c4-1 5-4 7.5-4.5M9 13c4 1 5 4 7.5 4.5"/>'),
  sibling: ic('<circle cx="6" cy="12" r="3"/><circle cx="19" cy="7" r="2.5"/><circle cx="19" cy="17" r="2.5" stroke-dasharray="2 2"/><path d="M9 11c4-1 5-3 7.5-3.5M9 13c4 1 5 3 7.5 3.5"/>'),
  tidy: ic('<circle cx="12" cy="12" r="2.5"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>'),
  alignL: ic('<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="7" height="4" rx="1"/>'),
  alignC: ic('<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>'),
  alignR: ic('<path d="M20 3v18"/><rect x="5" y="6" width="12" height="4" rx="1"/><rect x="10" y="14" width="7" height="4" rx="1"/>'),
  alignT: ic('<path d="M3 4h18"/><rect x="6" y="7" width="4" height="12" rx="1"/><rect x="14" y="7" width="4" height="7" rx="1"/>'),
  alignM: ic('<path d="M3 12h18"/><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/>'),
  alignB: ic('<path d="M3 20h18"/><rect x="6" y="5" width="4" height="12" rx="1"/><rect x="14" y="10" width="4" height="7" rx="1"/>'),
  distH: ic('<path d="M4 3v18M20 3v18"/><rect x="9.5" y="7" width="5" height="10" rx="1"/>'),
  distV: ic('<path d="M3 4h18M3 20h18"/><rect x="7" y="9.5" width="10" height="5" rx="1"/>'),
  grid: ic('<path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>'),
  page: ic('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>'),
  more: ic('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>', true),
  upload: ic('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>'),
  sketch: ic('<path d="M4 20c3-1 4-5 7-5s3 3 6 2 3-6 3-6"/><path d="m14 4 6 6-9 9H5v-6z"/>'),
  story: ic('<rect x="3" y="4" width="8" height="6" rx="1"/><rect x="13" y="4" width="8" height="6" rx="1"/><path d="M3 13h8M3 16h6M13 13h8M13 16h6"/>'),
  mood: ic('<rect x="3" y="3" width="10" height="11" rx="1.5"/><rect x="15" y="3" width="6" height="6" rx="1.5"/><rect x="15" y="11" width="6" height="10" rx="1.5"/><rect x="3" y="16" width="10" height="5" rx="1.5"/>'),
  visual: ic('<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M7 9H3M17 9h4M7 15H3M17 15h4"/><circle cx="3" cy="9" r=".8" fill="currentColor"/>'),
};
