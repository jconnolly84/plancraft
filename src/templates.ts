// Ready-made starting points. Each one adds its objects to the current (empty) page.

import { Point } from 'fabric';
import type { Editor, PageTpl } from './editor';
import { PicFrame, Box } from './objects';
import { TITLE_FONT, TEXT_FONT } from './fonts';

export type Template = { id: string; name: string; desc: string; icon: string; size: string; title: string; tip?: string };
export const TEMPLATES: Template[] = [
  { id: 'blank', name: 'Blank page', desc: 'Start with an empty page', icon: 'page', size: 'a4l', title: 'My plan' },
  { id: 'storyboard', name: 'Storyboard', desc: 'Frames for each shot, with timing, camera and sound notes', icon: 'story', size: 'a4l', title: 'My storyboard',
    tip: 'Double-click a frame to add a sketch or photo. Click the notes under it to fill them in. Add more pages with + at the bottom.' },
  { id: 'mood', name: 'Mood board', desc: 'Pictures, colour palette, fonts and keywords', icon: 'mood', size: 'a4l', title: 'My mood board',
    tip: 'Drag pictures from your computer onto the frames. Click a colour swatch to change its colour.' },
  { id: 'visual', name: 'Visualisation diagram', desc: 'Your design in the middle, with labelled annotations', icon: 'visual', size: 'a4l', title: 'My visualisation diagram',
    tip: 'Add your sketch or design to the middle, then drag each red dot onto the part its label is about.' },
  { id: 'concept', name: 'Concept design', desc: 'Upload a photo of your sketch and annotate it', icon: 'sketch', size: 'a4l', title: 'My concept design',
    tip: 'Drag each red dot onto your sketch. Add more labels with Annotate on the left.' },
  { id: 'mindmap', name: 'Mind map', desc: 'A central idea with branches', icon: 'mind', size: 'a4l', title: 'My mind map',
    tip: 'Click an idea, then press Tab to add a branch or Enter to add one next to it. Type to change the words.' },
];

/** Place a box by its top-left corner (outside edge of its shape). */
function at(ed: Editor, b: Box, x: number, y: number) {
  const p = b.pad();
  b.setPositionByOrigin(new Point(x + p + b.width / 2, y + p + b.height / 2), 'center', 'center');
  b.setCoords();
  ed.prepare(b);
  ed.canvas.add(b);
  return b;
}
function frame(ed: Editor, x: number, y: number, w: number, h: number, extra: any = {}) {
  const f = new PicFrame({ width: w, height: h, ...extra });
  f.setPositionByOrigin(new Point(x + w / 2, y + h / 2), 'center', 'center');
  f.setCoords();
  ed.prepare(f);
  ed.canvas.add(f);
  return f;
}
const header = (ed: Editor, title: string, sub?: string) => {
  const U = ed.U, m = 56 * U;
  const t = at(ed, ed.makeBox('title', title, { fontSize: 46 * U }), m, 40 * U);
  let bottom = t.outline().top + t.outline().height;
  if (sub) { const s = at(ed, ed.makeBox('text', sub, { fontSize: 19 * U, fill: '#475569', width: ed.size.w - 2 * m }), m, bottom + 6 * U); bottom = s.outline().top + s.outline().height; }
  return bottom + 26 * U;
};

export async function buildTemplate(ed: Editor, id: string, opts: { shots?: number; start?: number; asset?: any } = {}) {
  const U = ed.U, W = ed.size.w, H = ed.size.h, m = 56 * U;
  switch (id) {
    case 'storyboard': {
      const n = opts.shots || 6, start = opts.start || 1;
      const top = header(ed, start === 1 ? 'Storyboard' : 'Storyboard (continued)', 'Project:                                   Name:                                   Date:');
      const cols = n === 4 ? 2 : W > H ? 3 : 2, rows = Math.ceil(n / cols);
      const g = 30 * U, cw = (W - 2 * m - (cols - 1) * g) / cols, chAll = (H - top - m - (rows - 1) * g) / rows;
      const small = n >= 9;
      const fs = (small ? 14 : n === 4 ? 18 : 16) * U;
      const notesText = small ? 'Shot / angle:\nSound:\nNotes:' : 'Shot type and angle:\nCamera movement:\nSound / dialogue:\nLighting / location:';
      const lines = notesText.split('\n').length;
      for (let i = 0; i < n; i++) {
        const c = i % cols, r = Math.floor(i / cols);
        const x = m + c * (cw + g), y = top + r * (chAll + g);
        const shot = at(ed, ed.makeBox('label', `Shot ${start + i}`, { fontSize: fs * 1.1, fontWeight: 700, fill: '#ffffff', pcFill: '#0f172a', pcStroke: '#0f172a', pcShape: 'pill', pcPadF: 0.35 }), x, y);
        const sh = shot.outline().height;
        at(ed, ed.makeBox('text', 'Time:', { fontSize: fs, fill: '#334155', width: cw * 0.4, pcRole: 'time' }), x + cw * 0.6, y + sh / 2 - fs * 0.6);
        // The frame is 16:9; the notes box fills the space under it.
        const notesMin = lines * fs * 1.3 * 1.13 + fs * 1.2;
        const fy = y + sh + 8 * U;
        const fh = Math.min(cw * 9 / 16, chAll - sh - 8 * U - notesMin - 10 * U);
        const fw = Math.min(cw, fh * 16 / 9);
        frame(ed, x + (cw - fw) / 2, fy, fw, fh, { stroke: '#0f172a', strokeWidth: 2.5 * U, fill: '#f1f5f9', pcHint: 'Double-click to add a sketch' });
        const room = chAll - sh - 8 * U - fh - 10 * U;
        const lh = Math.max(1.3, Math.min(2.4, (room - fs * 1.2) / (lines * fs * 1.13)));
        const notes = ed.makeBox('text', notesText, { fontSize: fs, width: cw - fs * 1.2, pcShape: 'rect', pcFill: '#f8fafc', pcStroke: '#cbd5e1', pcStrokeW: 1.5 * U, pcPadF: 0.6, lineHeight: lh, fill: '#334155', pcRole: 'notes' });
        at(ed, notes, x, fy + fh + 10 * U);
      }
      break;
    }
    case 'mood': {
      const top = header(ed, 'Mood board: my theme', 'Who is it for? What look and feeling should it give?');
      const side = Math.round((W - 2 * m) * 0.27), gap = 18 * U;
      const lw = W - 2 * m - side - 30 * U, lh = H - top - m;
      // A 4 x 3 grid with a big picture top-left and a wide one top-right.
      const cw = (lw - 3 * gap) / 4, ch = (lh - 2 * gap) / 3;
      const tiles: [number, number, number, number][] = [[0, 0, 2, 2], [2, 0, 2, 1], [2, 1, 1, 1], [3, 1, 1, 1], [0, 2, 1, 1], [1, 2, 1, 1], [2, 2, 2, 1]];
      for (const [cx, cy, sw, sh] of tiles) frame(ed, m + cx * (cw + gap), top + cy * (ch + gap), sw * cw + (sw - 1) * gap, sh * ch + (sh - 1) * gap, { pcRadius: 14 * U, pcHint: 'Add a picture' });
      const sx = W - m - side;
      let y = top;
      const h3 = (t: string) => { const b = at(ed, ed.makeBox('heading', t, { fontSize: 24 * U }), sx, y); y = b.getBoundingRect().top + b.getBoundingRect().height + 12 * U; };
      h3('Colour palette');
      const sw = (side - 2 * 14 * U) / 3;
      const cols = ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51', '#f8f5f0'];
      cols.forEach((c, i) => {
        const s = ed.addSwatch(c, new Point(sx + (i % 3) * (sw + 14 * U) + sw / 2, y + Math.floor(i / 3) * (sw * 1.42 + 14 * U) + sw * 0.71));
        s.set({ width: sw, height: sw * 1.42 }); s.setCoords();
      });
      y += 2 * (sw * 1.42 + 14 * U) + 14 * U;
      h3('Fonts');
      const f1 = at(ed, ed.makeBox('text', 'Aa  Heading font', { fontFamily: TITLE_FONT, fontSize: 30 * U, fontWeight: 700, width: side }), sx, y);
      y = f1.getBoundingRect().top + f1.getBoundingRect().height + 6 * U;
      const f2 = at(ed, ed.makeBox('text', 'Aa  Body text font', { fontFamily: TEXT_FONT, fontSize: 20 * U, width: side }), sx, y);
      y = f2.getBoundingRect().top + f2.getBoundingRect().height + 22 * U;
      h3('Keywords');
      let kx = sx;
      for (const w of ['bold', 'bright', 'fun']) {
        const k = ed.makeBox('label', w, { pcShape: 'pill', pcFill: '#e0f2fe', pcStroke: '#0369a1', pcStrokeW: 2 * U, fontSize: 20 * U });
        at(ed, k, kx, y);
        kx += k.width + k.pad() * 2 + 10 * U;
      }
      break;
    }
    case 'visual': {
      const top = header(ed, 'Visualisation diagram: my product', 'Client:                                   Target audience:                                   Name:');
      const fw = W * 0.4, fh = H - top - m - 10 * U;
      const fx = (W - fw) / 2, fy = top;
      const f = frame(ed, fx, fy, fw, fh, { pcHint: 'Double-click to add your design', stroke: '#94a3b8', strokeWidth: 2 * U, pcRole: 'sketch' });
      void f;
      const left = ['Layout: where the main parts go', 'Colours: which colours and why', 'Fonts: the styles of the text'];
      const right = ['Images: the pictures or graphics', 'Text: the words on it', 'Audience: why it suits them'];
      const lx = m + 150 * U, rx = W - m - 150 * U;
      left.forEach((t, i) => {
        const y = fy + fh * (0.17 + i * 0.33);
        ed.addAnnotation(new Point(fx + fw * 0.2, y + 20 * U), t, new Point(lx, y));
      });
      right.forEach((t, i) => {
        const y = fy + fh * (0.17 + i * 0.33);
        ed.addAnnotation(new Point(fx + fw * 0.8, y + 20 * U), t, new Point(rx, y));
      });
      break;
    }
    case 'concept': {
      const top = header(ed, 'Concept design: my idea', 'Version 1   Name:');
      const fw = W * 0.56, fh = H - top - m;
      const f = frame(ed, (W - fw) / 2, top, fw, fh, { pcHint: 'Double-click to add a photo of your sketch', pcRole: 'sketch', pcClean: false });
      if (opts.asset) ed.fillFrame(f, opts.asset);
      const r = f.getBoundingRect();
      ed.addAnnotation(new Point(r.left + r.width * 0.3, r.top + r.height * 0.3), 'What is this part? Why did you choose it?', new Point(m + 150 * U, r.top + r.height * 0.25));
      ed.addAnnotation(new Point(r.left + r.width * 0.7, r.top + r.height * 0.65), 'Colour or material ideas', new Point(W - m - 150 * U, r.top + r.height * 0.7));
      const n = ed.addBox('note', new Point(W - m - 140 * U, top + 90 * U), 'Ideas to improve it:');
      void n;
      break;
    }
    case 'mindmap': {
      const root = ed.addNode(null, 'Main idea', new Point(W / 2, H / 2));
      for (let i = 1; i <= 4; i++) ed.addNode(root, `Idea ${i}`);
      ed.tidy(root);
      break;
    }
  }
  ed.canvas.discardActiveObject();
  ed.canvas.requestRenderAll();
}

/** What the next page should be when you press + on a templated page. */
export function nextPageTpl(tpl?: PageTpl): PageTpl | undefined {
  if (tpl?.id === 'storyboard') return { id: 'storyboard', n: tpl.n || 6, start: (tpl.start || 1) + (tpl.n || 6) };
  return undefined;
}
