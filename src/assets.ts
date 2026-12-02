// Pictures used in the plan. Each picture is stored once (by an id made from its contents) and
// shared by every frame that shows it. Big photos are made smaller when they come in, so old
// computers stay quick: the longest side is at most MAX_SIDE pixels.

export const MAX_SIDE = 2000;

export type Asset = { id: string; blob: Blob; type: string; name: string; img: HTMLImageElement; w: number; h: number };

const assets = new Map<string, Asset>();
const listeners = new Set<() => void>();

export function onAssetsChanged(fn: () => void) { listeners.add(fn); }
function changed() { listeners.forEach(f => f()); }

export function getAsset(id: string | null | undefined): Asset | undefined { return id ? assets.get(id) : undefined; }
export function allAssets(): Asset[] { return [...assets.values()]; }
export function clearAssets() { assets.clear(); changed(); }

async function hashBlob(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d).slice(0, 10)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file is not a picture this browser can open.')); };
    img.src = url;
  });
}

function hasTransparency(img: HTMLImageElement): boolean {
  const c = document.createElement('canvas');
  const s = Math.min(1, 200 / Math.max(img.naturalWidth, img.naturalHeight));
  c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

// Add a picture from a file the pupil chose, dropped or pasted. Returns the stored asset.
export async function importPicture(file: Blob, name = 'picture'): Promise<Asset> {
  if (file.type && !file.type.startsWith('image/')) throw new Error(`"${name}" is not a picture.`);
  if (/heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(name)) {
    throw new Error(`"${name}" is an iPhone HEIC photo. Change it to JPG first (on the iPhone: Settings > Camera > Formats > Most Compatible), or take a screenshot of it.`);
  }
  let img = await loadImage(file);
  let blob: Blob = file;
  let type = file.type || 'image/png';
  const big = Math.max(img.naturalWidth, img.naturalHeight);
  const keepPng = type === 'image/png' || type === 'image/gif' || type === 'image/webp' ? hasTransparency(img) : false;
  if (big > MAX_SIDE || !/^image\/(png|jpeg|webp|gif)$/.test(type)) {
    const s = Math.min(1, MAX_SIDE / big);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    const x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    type = keepPng ? 'image/png' : 'image/jpeg';
    blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), type, 0.9));
    URL.revokeObjectURL(img.src);
    img = await loadImage(blob);
  }
  return addAsset(blob, type, name, img);
}

async function addAsset(blob: Blob, type: string, name: string, img?: HTMLImageElement, knownId?: string): Promise<Asset> {
  const id = knownId || (await hashBlob(blob));
  const have = assets.get(id);
  if (have) { if (img && img !== have.img) URL.revokeObjectURL(img.src); return have; }
  img = img || (await loadImage(blob));
  const a: Asset = { id, blob, type, name, img, w: img.naturalWidth, h: img.naturalHeight };
  assets.set(id, a);
  changed();
  return a;
}

// Used when opening a saved plan or a recovery copy.
export async function restoreAsset(id: string, blob: Blob, type: string, name: string) {
  return addAsset(blob, type, name, undefined, id);
}

export function removeUnused(used: Set<string>) {
  let any = false;
  for (const id of [...assets.keys()]) if (!used.has(id)) { URL.revokeObjectURL(assets.get(id)!.img.src); assets.delete(id); any = true; }
  if (any) changed();
}
