// The school font library (the same 148 families as PhotoCraft, VectorCraft and FilmCraft).
// A font's files are downloaded only when a plan first uses it.

import { cache } from 'fabric';

export type Face = { style: string; weight: number; italic: boolean; variable: boolean; wght: [number, number] | null; file: string; size: number };
export type Family = { family: string; category: string; licence: string; licenceFile: string; faces: Face[] };

const BASE = './school-fonts/';
let catalog: Family[] = [];
let ready: Promise<Family[]> | null = null;
const loading = new Map<string, Promise<void>>();
const listeners = new Set<(family: string) => void>();

// Fonts that suit planning documents, listed first in every font menu.
export const PLAN_FONTS = ['Poppins', 'Lexend', 'Inter', 'Montserrat', 'Open Sans', 'Lato', 'Raleway', 'Oswald', 'Bebas Neue', 'Playfair Display', 'Quicksand', 'Caveat', 'Kalam', 'Patrick Hand', 'Architects Daughter', 'Indie Flower', 'Permanent Marker'];
export const TITLE_FONT = 'Poppins';
export const TEXT_FONT = 'Lexend';
export const HAND_FONT = 'Kalam';
export const SYSTEM_FONTS = ['Arial', 'Comic Sans MS', 'Georgia', 'Verdana'];

export function onFontLoaded(fn: (family: string) => void) { listeners.add(fn); }

export function loadCatalog(): Promise<Family[]> {
  ready ||= fetch(BASE + 'school-fonts.json')
    .then(r => r.json())
    .then(d => (catalog = d.families as Family[]))
    .catch(() => (catalog = []));
  return ready;
}
export const families = () => catalog;

export async function ensureFont(family: string): Promise<void> {
  if (!family || SYSTEM_FONTS.includes(family)) return;
  await loadCatalog();
  const fam = catalog.find(f => f.family === family);
  if (!fam) return;
  let p = loading.get(family);
  if (!p) {
    p = Promise.all(fam.faces.map(async face => {
      const weight = face.variable && face.wght ? `${face.wght[0]} ${face.wght[1]}` : String(face.weight);
      const ff = new FontFace(family, `url("${BASE}${encodeURI(face.file)}")`, { weight, style: face.italic ? 'italic' : 'normal' });
      await ff.load();
      (document.fonts as any).add(ff);
    })).then(() => {
      cache.clearFontCache(family);
      listeners.forEach(f => f(family));
    }).catch(() => { loading.delete(family); });
    loading.set(family, p);
  }
  return p;
}

export async function ensureFonts(list: Iterable<string>) {
  await Promise.all([...new Set(list)].map(f => ensureFont(f)));
}

export function hasBold(family: string) {
  const fam = catalog.find(f => f.family === family);
  if (!fam) return SYSTEM_FONTS.includes(family);
  return fam.faces.some(f => f.weight >= 600 || (f.variable && f.wght && f.wght[1] >= 600));
}

// Font names used by a page's objects.
export function fontsIn(objects: any[]): string[] {
  const out: string[] = [];
  const walk = (o: any) => {
    if (!o) return;
    if (o.fontFamily) out.push(o.fontFamily);
    if (Array.isArray(o.styles)) for (const st of o.styles) { if (st?.style?.fontFamily) out.push(st.style.fontFamily); }
    else if (o.styles) for (const line of Object.values(o.styles) as any[]) for (const st of Object.values(line) as any[]) if (st?.fontFamily) out.push(st.fontFamily);
    (o.objects || []).forEach(walk);
  };
  objects.forEach(walk);
  return out;
}
