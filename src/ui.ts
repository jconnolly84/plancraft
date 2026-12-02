// The interface around the canvas: the toolbar on the left, settings for what is selected on the
// right, the pages strip, the start screen, Help, Recovery and keyboard shortcuts.

import { FabricObject, ActiveSelection, Rect, Ellipse, Triangle, Polygon } from 'fabric';
import { type Editor, PAGE_SIZES, BRANCH_COLOURS, NOTE_COLOURS, type BoxKind, type ShapeKind, type PageTpl } from './editor';
import { Box, PicFrame, Swatch, Pin, Connector } from './objects';
import { TEMPLATES, buildTemplate, nextPageTpl, type Template } from './templates';
import { clearAssets, importPicture, removeUnused, type Asset } from './assets';
import { families, loadCatalog, PLAN_FONTS, SYSTEM_FONTS } from './fonts';
import { h, $, toast, ICONS } from './util';
import * as io from './fileio';

const COLOURS = ['#0f172a', '#ffffff', '#e11d48', '#f97316', '#f59e0b', '#10b981', '#14b8a6', '#3b82f6', '#6366f1', '#8b5cf6', '#ec4899', '#64748b'];
const ANNOT_COLOURS = ['#e11d48', '#f97316', '#10b981', '#2563eb', '#7c3aed', '#0f172a'];
const PAGE_COLOURS = ['#ffffff', '#f8fafc', '#fefce8', '#f0fdf4', '#eff6ff', '#fdf2f8', '#1e293b'];

// ---- small controls -------------------------------------------------------------------------------
function slider(label: string, value: number, min: number, max: number, step: number, onInput: (v: number) => void, onChange?: (v: number) => void, fmt = (v: number) => String(Math.round(v))) {
  const out = h('output', {}, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value: String(value), 'aria-label': label }) as HTMLInputElement;
  inp.addEventListener('input', () => { out.textContent = fmt(+inp.value); onInput(+inp.value); });
  if (onChange) inp.addEventListener('change', () => onChange(+inp.value));
  return h('div', { class: 'field' }, h('label', {}, label, out), inp);
}
function toHex(c: any): string {
  if (typeof c !== 'string' || !c || c === 'transparent') return '#ffffff';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + [...c.slice(1)].map(x => x + x).join('');
  const d = document.createElement('canvas').getContext('2d')!;
  d.fillStyle = c;
  return /^#/.test(d.fillStyle) ? d.fillStyle : '#ffffff';
}
function colour(label: string, value: string, onPick: (v: string) => void, opts: { none?: boolean; list?: string[] } = {}) {
  const inp = h('input', { type: 'color', value: toHex(value), 'aria-label': `${label}: any colour` }) as HTMLInputElement;
  inp.addEventListener('change', () => onPick(inp.value));
  const sw = h('div', { class: 'swatches' }, (opts.list || COLOURS).map(c => h('button', { type: 'button', class: toHex(value) === c && value !== 'transparent' && value ? 'on' : '', style: `background:${c}`, title: c, 'aria-label': `${label}: ${c}`, onclick: () => { inp.value = c; onPick(c); } })));
  if (opts.none) sw.append(h('button', { type: 'button', class: !value || value === 'transparent' ? 'on none' : 'none', title: 'None', 'aria-label': `${label}: none`, onclick: () => onPick('') }));
  return h('div', { class: 'field' }, h('label', {}, label), h('div', { class: 'row tight' }, inp, sw));
}
function chips(items: { id: string; name: string; tip?: string }[], current: string, pick: (id: string) => void) {
  return h('div', { class: 'chips' }, items.map(i => h('button', { type: 'button', class: i.id === current ? 'on' : '', title: i.tip || i.name, 'aria-pressed': String(i.id === current), onclick: () => pick(i.id) }, i.name)));
}
function check(label: string, on: boolean, change: (v: boolean) => void) {
  return h('label', { class: 'row check' }, h('input', { type: 'checkbox', checked: on, onchange: (e: any) => change(e.target.checked) }), label);
}
function iconBtn(icon: string, label: string, click: () => void, extra: Record<string, any> = {}) {
  return h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, html: ICONS[icon], onclick: click, ...extra });
}
function fontSelect(current: string, pick: (f: string) => void) {
  const sel = h('select', { 'aria-label': 'Font' }) as HTMLSelectElement;
  const fams = families();
  const add = (label: string, list: string[]) => {
    if (!list.length) return;
    const g = h('optgroup', { label });
    list.forEach(f => g.append(h('option', { value: f, selected: f === current }, f)));
    sel.append(g);
  };
  add('Good for plans', PLAN_FONTS.filter(f => fams.some(x => x.family === f)));
  const cats = [...new Set(fams.map(f => f.category))].sort();
  cats.forEach(c => add(c, fams.filter(f => f.category === c && !PLAN_FONTS.includes(f.family)).map(f => f.family)));
  add('Computer fonts', SYSTEM_FONTS);
  if (![...sel.options].some(o => o.value === current)) sel.prepend(h('option', { value: current, selected: true }, current));
  sel.addEventListener('change', () => pick(sel.value));
  return h('div', { class: 'field' }, h('label', {}, 'Font'), sel);
}

type Tool = { id: string; icon: string; name: string; tip: string; menu?: { id: string; icon?: string; name: string; tip?: string }[] };
const TOOLS: (Tool | '-')[] = [
  { id: 'select', icon: 'select', name: 'Select', tip: 'Select and move things (V)' },
  { id: 'hand', icon: 'hand', name: 'Move page', tip: 'Drag to move around the page (H, or hold Space)' },
  '-',
  { id: 'picture', icon: 'picture', name: 'Picture', tip: 'Add a picture or a photo of your sketch' },
  { id: 'frame', icon: 'frame', name: 'Frame', tip: 'An empty frame to drop a picture into' },
  { id: 'text', icon: 'text', name: 'Text', tip: 'Titles, headings and text', menu: [
    { id: 'title', name: 'Title' }, { id: 'heading', name: 'Heading' }, { id: 'text', name: 'Text' }, { id: 'hand', name: 'Handwriting' }, { id: 'flow', name: 'Text in a box' },
  ] },
  { id: 'note', icon: 'note', name: 'Sticky note', tip: 'A coloured sticky note' },
  { id: 'annotate', icon: 'label', name: 'Annotate', tip: 'A label with a line to a dot. Drag the dot onto the part you mean.' },
  { id: 'marker', icon: 'marker', name: 'Number', tip: 'Numbered markers (1, 2, 3…) to explain in a key' },
  '-',
  { id: 'shapes', icon: 'rect', name: 'Shapes', tip: 'Boxes, circles and other shapes', menu: [
    { id: 'rect', icon: 'rect', name: 'Box' }, { id: 'round', icon: 'round', name: 'Rounded box' }, { id: 'circle', icon: 'circle', name: 'Circle' }, { id: 'diamond', icon: 'diamond', name: 'Diamond' }, { id: 'triangle', icon: 'triangle', name: 'Triangle' },
  ] },
  { id: 'lines', icon: 'arrow', name: 'Lines', tip: 'Lines and arrows', menu: [
    { id: 'line', icon: 'line', name: 'Line' }, { id: 'arrow', icon: 'arrow', name: 'Arrow' }, { id: 'arrow2', icon: 'arrow2', name: 'Two-way arrow' },
    { id: 'connect', icon: 'connect', name: 'Join two things', tip: 'Drag from one thing to another. The arrow stays joined when you move them.' },
  ] },
  { id: 'connect', icon: 'connect', name: 'Join', tip: 'Join two things with an arrow that follows them (J)' },
  { id: 'swatch', icon: 'swatch', name: 'Colour', tip: 'A colour swatch for a colour palette' },
  { id: 'mind', icon: 'mind', name: 'Mind map', tip: 'Start a mind map, or add a branch to the selected idea (Tab)' },
];

// ---------------------------------------------------------------------------------------------------
export class UI {
  private pickTarget: PicFrame | null = null;
  private pickThen: ((a: Asset | null) => void) | null = null;
  constructor(public ed: Editor) {}

  start() {
    const ed = this.ed;
    ed.onSelection = objs => this.props(objs);
    ed.onAdjust = f => { this.hint(); this.props(ed.canvas.getActiveObjects()); void f; };
    ed.onPages = () => this.pages();
    ed.onMessage = (m, k) => toast(m, k === 'error' ? 'error' : 'info');
    ed.onZoom = () => { $('#zoom-label').textContent = `${ed.zoomPercent()}%`; };
    ed.onTool = () => { this.toolbarState(); this.hint(); };
    ed.onFrameWantsPicture = f => this.choosePicture(f);
    ed.onDropProject = f => this.openFile(f);
    let rt = 0;
    ed.onChange = () => {
      io.markChanged();
      this.undoState();
      clearTimeout(rt);
      rt = window.setTimeout(() => io.writeRecovery(ed).catch(() => {}), 2500);
    };
    this.toolbar();
    this.topbar();
    this.helpText();
    this.recoveryText();
    this.keys();
    this.props([]);
    $('#zoom').addEventListener('click', e => {
      const z = (e.target as HTMLElement).closest('button')?.dataset.zoom;
      if (z === 'in') ed.zoomBy(1.25); else if (z === 'out') ed.zoomBy(0.8); else if (z === 'fit') ed.zoomFit();
    });
    $('#pg-add').onclick = () => this.addPage();
    $('#pg-dup').onclick = () => ed.addPage('copy');
    $('#pg-del').onclick = () => { if (confirm(`Delete page ${ed.current + 1}? (Undo cannot bring a deleted page back.)`)) ed.deletePage(); };
    $('#pg-left').onclick = () => ed.movePage(-1);
    $('#pg-right').onclick = () => ed.movePage(1);
    $('#pg-tpl-list').replaceChildren(...TEMPLATES.map(t => h('button', { type: 'button', onclick: () => { ($('#pg-tpl') as HTMLDetailsElement).open = false; this.addPage(t.id); } }, h('span', { html: ICONS[t.icon] }), t.name)));
    const fp = $('#file-pictures') as HTMLInputElement;
    fp.onchange = async () => {
      const files = [...(fp.files || [])]; fp.value = '';
      const target = this.pickTarget, then = this.pickThen;
      this.pickTarget = null; this.pickThen = null;
      if (!files.length) { then?.(null); return; }
      if (then) { try { then(await importPicture(files[0], files[0].name)); } catch (e: any) { toast(e?.message || String(e), 'error'); then(null); } return; }
      if (target && ed.canvas.getObjects().includes(target)) {
        try { const a = await importPicture(files[0], files[0].name); target.set({ pcAsset: null }); ed.select(target); ed.fillFrame(target, a); }
        catch (e: any) { toast(e?.message || String(e), 'error'); }
        if (files.length > 1) await ed.placePictures(files.slice(1));
      } else await ed.placePictures(files);
      this.props(ed.canvas.getActiveObjects());
    };
    const fc = $('#file-plan') as HTMLInputElement;
    fc.onchange = async () => { const f = fc.files?.[0]; fc.value = ''; if (f) this.openFile(f); };
    // Save reminder every 10 minutes.
    setInterval(() => { if (io.hasUnsaved() && io.unsavedMinutes() >= 10) toast('You have not saved for a while. Click "Save" to keep a copy of your plan.', 'info', 9000); }, 10 * 60000);
    window.addEventListener('beforeunload', e => { if (io.hasUnsaved()) { e.preventDefault(); e.returnValue = ''; } });
    loadCatalog().then(() => this.props(ed.canvas.getActiveObjects()));
  }

  undoState() {
    ($('#btn-undo') as HTMLButtonElement).disabled = !this.ed.canUndo();
    ($('#btn-redo') as HTMLButtonElement).disabled = !this.ed.canRedo();
  }
  status(t: string) { $('#status').textContent = t; }
  hint() {
    const ed = this.ed, el = $('#stage-hint');
    let t = '';
    if (ed.adjusting) t = 'Drag to move the picture inside its frame. Scroll (or use the slider on the right) to zoom. Click outside or press Esc when you have finished.';
    else if (ed.tool === 'connect') t = 'Drag from one thing to another to join them with an arrow. Press Esc when you have finished.';
    else if (ed.tool === 'hand') t = 'Drag to move around the page. Press Esc to go back to selecting.';
    el.textContent = t;
    el.hidden = !t;
  }

  // ---- top bar -------------------------------------------------------------------------------
  topbar() {
    const ed = this.ed;
    const title = $('#title') as HTMLInputElement;
    title.value = ed.doc.title;
    title.addEventListener('input', () => { ed.doc.title = title.value || 'My plan'; ed.onChange(); });
    $('#btn-new').onclick = () => this.welcome(true);
    $('#btn-save').onclick = async () => { this.status('Saving…'); try { await io.savePlan(ed); toast('Your plan file (.plancraft) is in your Downloads. Keep it safe, and open it again with "New / open".'); } catch (e: any) { toast(`Saving did not work: ${e?.message || e}`, 'error'); } finally { this.status(''); } };
    $('#btn-export').onclick = () => this.run(() => io.exportImage(ed, 'png', 'this', t => this.status(t)), 'Exported a PNG picture to your Downloads.');
    $('#more-exports').addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      ($('#more-exports') as HTMLDetailsElement).open = false;
      const k = b.dataset.export;
      if (k === 'pdf') this.run(() => io.exportPdf(ed, t => this.status(t)), 'Exported a PDF to your Downloads.');
      else if (k === 'jpg-this') this.run(() => io.exportImage(ed, 'jpg', 'this', t => this.status(t)), 'Exported a JPG picture to your Downloads.');
      else if (k === 'png-all') this.run(() => io.exportImage(ed, 'png', 'all', t => this.status(t)), 'Exported your pages to your Downloads.');
      else if (k === 'jpg-all') this.run(() => io.exportImage(ed, 'jpg', 'all', t => this.status(t)), 'Exported your pages to your Downloads.');
    });
    $('#btn-undo').onclick = () => ed.undo().then(() => this.undoState());
    $('#btn-redo').onclick = () => ed.redo().then(() => this.undoState());
    $('#btn-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));
    document.addEventListener('fullscreenchange', () => { $('#btn-full').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
    const menus = [...document.querySelectorAll<HTMLDetailsElement>('details.menu')];
    menus.forEach(m => m.addEventListener('toggle', () => { if (m.open) menus.forEach(o => o !== m && (o.open = false)); }));
    document.addEventListener('pointerdown', e => {
      menus.forEach(m => { if (m.open && !m.contains(e.target as Node)) m.open = false; });
      const fly = $('#flyout');
      if (!fly.hidden && !fly.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('[data-menu]')) fly.hidden = true;
    });
    this.undoState();
  }

  async run(fn: () => Promise<any>, done: string) {
    try { await fn(); toast(done); } catch (e: any) { toast(`That did not work: ${e?.message || e}`, 'error'); } finally { this.status(''); }
  }

  // ---- toolbar -----------------------------------------------------------------------------------
  toolbar() {
    const bar = $('#tools');
    bar.replaceChildren(...TOOLS.map(t => t === '-' ? h('hr', {}) : h('button', {
      type: 'button', 'data-tool': t.id, 'data-menu': t.menu ? t.id : null, title: t.tip, 'aria-label': t.name, 'aria-haspopup': t.menu ? 'true' : null,
      onclick: (e: MouseEvent) => this.useTool(t, e.currentTarget as HTMLElement),
    }, h('span', { html: ICONS[t.icon] }), h('span', { class: 'tl' }, t.name))));
    this.toolbarState();
  }
  toolbarState() {
    const tool = this.ed.tool;
    document.querySelectorAll<HTMLElement>('#tools button').forEach(b => {
      const id = b.dataset.tool!;
      const on = (id === 'select' || id === 'hand' || id === 'connect') && id === tool;
      b.classList.toggle('on', on);
      if (id === 'select' || id === 'hand' || id === 'connect') b.setAttribute('aria-pressed', String(on));
    });
  }
  private flyout(t: Tool, btn: HTMLElement) {
    const fly = $('#flyout');
    if (!fly.hidden && fly.dataset.for === t.id) { fly.hidden = true; return; }
    fly.dataset.for = t.id;
    fly.replaceChildren(h('div', { class: 'fly-title' }, t.name), ...t.menu!.map(m => h('button', {
      type: 'button', title: m.tip || m.name, onclick: () => { fly.hidden = true; this.addThing(t.id, m.id); },
    }, m.icon ? h('span', { html: ICONS[m.icon] }) : h('span', { class: `fly-sample s-${m.id}` }, 'Aa'), m.name)));
    const r = btn.getBoundingClientRect();
    fly.style.left = `${r.right + 6}px`;
    fly.style.top = `${Math.max(8, Math.min(r.top, innerHeight - 60 - t.menu!.length * 44))}px`;
    fly.hidden = false;
  }
  private useTool(t: Tool, btn: HTMLElement) {
    const ed = this.ed;
    if (t.menu) { this.flyout(t, btn); return; }
    $('#flyout').hidden = true;
    if (t.id === 'select' || t.id === 'hand' || t.id === 'connect') { ed.setTool(ed.tool === t.id && t.id !== 'select' ? 'select' : (t.id as any)); return; }
    this.addThing(t.id);
  }
  /** Add something from the toolbar. */
  addThing(group: string, kind?: string) {
    const ed = this.ed;
    if (ed.tool !== 'select') ed.setTool('select');
    const sel = ed.canvas.getActiveObject();
    switch (group) {
      case 'picture': this.choosePicture(sel instanceof PicFrame && !sel.pcAsset ? sel : null); break;
      case 'frame': ed.addFrame(); break;
      case 'text': { const b = ed.addBox(kind as BoxKind); if (kind !== 'title' && kind !== 'heading') { b.enterEditing(); b.selectAll(); } break; }
      case 'note': { const b = ed.addBox('note'); b.enterEditing(); b.selectAll(); break; }
      case 'annotate': {
        const at = sel && !(sel instanceof ActiveSelection) && !(sel instanceof Connector) ? sel.getCenterPoint() : undefined;
        const b = ed.addAnnotation(at, '');
        const type = () => { ed.select(b); b.enterEditing(); b.selectAll(); ed.canvas.requestRenderAll(); };
        // If the "how to label" popup opens, start typing only after it is closed.
        if (!this.howTo('label', false, type)) { type(); toast('Type your label, then drag the red dot onto the part you mean.'); }
        break;
      }
      case 'marker': ed.addMarker(); break;
      case 'shapes': ed.addShape(kind as ShapeKind); break;
      case 'lines': if (kind === 'connect') ed.setTool('connect'); else ed.addLine(kind as any); break;
      case 'swatch': ed.addSwatch(COLOURS[(ed.objects().filter(o => o instanceof Swatch).length + 2) % COLOURS.length]); break;
      case 'mind': {
        if (ed.isNode(sel)) { this.editNew(ed.addNode(sel)); break; }
        const root = ed.addNode(null, 'Main idea');
        this.editNew(root);
        toast('Type your main idea. Press Tab to add a branch, or Enter to add one next to it.', 'info', 8000);
        break;
      }
    }
  }
  private editNew(b: Box) { const ed = this.ed; ed.select(b); b.enterEditing(); b.selectAll(); ed.canvas.requestRenderAll(); }

  choosePicture(target: PicFrame | null, then?: (a: Asset | null) => void) {
    this.pickTarget = target;
    this.pickThen = then || null;
    const fp = $('#file-pictures') as HTMLInputElement;
    fp.multiple = !then && !target;
    fp.click();
  }

  // ---- settings for what is selected ------------------------------------------------------------
  props(objs: FabricObject[]) {
    const ed = this.ed, box = $('#props');
    if (!ed.page) return;
    const k: any[] = [];
    if (!objs.length) k.push(...this.pageProps());
    else if (objs.length > 1) {
      k.push(h('h2', {}, `${objs.length} things selected`), h('p', {}, 'Drag to move them together.'));
      k.push(...this.alignFields(true));
    } else {
      const o: any = objs[0];
      if (ed.isLocked(o)) {
        k.push(h('h2', {}, 'Locked'), h('p', {}, 'This is locked so it cannot be moved or changed by accident.'), h('button', { type: 'button', class: 'wide-btn', onclick: () => ed.toggleLock() }, 'Unlock'));
        box.replaceChildren(...k);
        return;
      }
      if (o instanceof Pin || (o instanceof Connector && o.pcOwner)) k.push(...this.annotationPartProps(o));
      else if (o instanceof Box) k.push(...this.boxProps(o));
      else if (o instanceof PicFrame) k.push(...this.frameProps(o));
      else if (o instanceof Swatch) k.push(...this.swatchProps(o));
      else if (o instanceof Connector) k.push(...this.connectorProps(o));
      else if (o instanceof Rect || o instanceof Ellipse || o instanceof Triangle || o instanceof Polygon) k.push(...this.shapeProps(o));
      if (!(o instanceof Pin)) k.push(...this.alignFields(false));
    }
    k.push(...this.actions(objs));
    box.replaceChildren(...k);
  }

  private pageProps(): any[] {
    const ed = this.ed;
    const tpl = TEMPLATES.find(t => t.id === ed.page.tpl?.id);
    return [
      h('h2', {}, `Page ${ed.current + 1}`),
      tpl?.tip ? h('p', { class: 'tip' }, tpl.tip) : h('p', { class: 'tip' }, 'Add things with the buttons on the left. Click something to change it here. Double-click an empty part of the page to type.'),
      colour('Page colour', ed.page.bg, c => { ed.setBackground(c || '#ffffff'); this.props([]); }, { list: PAGE_COLOURS }),
      check('Show a grid (things snap to it)', !!ed.doc.grid, v => ed.setGrid(v)),
      h('h3', {}, 'Page size'),
      h('p', {}, `${ed.size.name}. Choose the size when you start a new plan.`),
    ];
  }

  private actions(objs: FabricObject[]): any[] {
    const ed = this.ed;
    if (!objs.length) return [];
    const locked = objs.every((o: any) => o.pcLocked);
    return [
      h('h3', {}, 'Arrange'),
      h('div', { class: 'act' },
        iconBtn('front', 'Bring to front', () => ed.arrange('front')),
        iconBtn('back', 'Send to back', () => ed.arrange('back')),
        iconBtn('dup', 'Duplicate (Ctrl+D)', () => ed.duplicate()),
        iconBtn(locked ? 'unlock' : 'lock', locked ? 'Unlock' : 'Lock so it cannot move', () => ed.toggleLock()),
        iconBtn('del', 'Delete (Delete key)', () => ed.deleteSelected(), { class: 'icon-btn danger' }),
      ),
    ];
  }

  private alignFields(many: boolean): any[] {
    const ed = this.ed;
    const k: any[] = [
      h('h3', {}, many ? 'Line up' : 'Line up with the page'),
      h('div', { class: 'act' },
        iconBtn('alignL', 'Line up left edges', () => ed.align('left')), iconBtn('alignC', 'Line up centres', () => ed.align('centre')), iconBtn('alignR', 'Line up right edges', () => ed.align('right')),
        iconBtn('alignT', 'Line up top edges', () => ed.align('top')), iconBtn('alignM', 'Line up middles', () => ed.align('middle')), iconBtn('alignB', 'Line up bottom edges', () => ed.align('bottom')),
      ),
    ];
    if (many) k.push(h('div', { class: 'act' }, iconBtn('distH', 'Space out evenly across', () => ed.align('spreadH')), iconBtn('distV', 'Space out evenly down', () => ed.align('spreadV'))));
    return k;
  }

  private textFields(t: Box): any[] {
    const ed = this.ed, U = ed.U;
    const align = (a: string, icon: string, label: string) => h('button', { type: 'button', class: t.textAlign === a ? 'on' : '', 'aria-label': label, title: label, html: ICONS[icon], onclick: () => { ed.setProp(t, { textAlign: a }); this.props([t]); } });
    const bold = t.fontWeight === 'bold' || +t.fontWeight >= 600;
    return [
      fontSelect(t.fontFamily, f => ed.setFont(t, f)),
      slider('Text size', t.fontSize / U, 8, 160, 1, v => ed.setProp(t, { fontSize: v * U }, false), () => ed.commit()),
      h('div', { class: 'row' },
        h('div', { class: 'seg' },
          h('button', { type: 'button', class: bold ? 'on' : '', 'aria-label': 'Bold', title: 'Bold', style: 'font-weight:700', onclick: () => { ed.setProp(t, { fontWeight: bold ? 'normal' : 'bold' }); this.props([t]); } }, 'B'),
          h('button', { type: 'button', class: t.fontStyle === 'italic' ? 'on' : '', 'aria-label': 'Italic', title: 'Italic', style: 'font-style:italic', onclick: () => { ed.setProp(t, { fontStyle: t.fontStyle === 'italic' ? 'normal' : 'italic' }); this.props([t]); } }, 'I'),
        ),
        h('div', { class: 'seg' }, align('left', 'alignL', 'Text on the left'), align('center', 'alignC', 'Text in the centre'), align('right', 'alignR', 'Text on the right')),
      ),
      colour('Text colour', t.fill as string, c => { ed.setProp(t, { fill: c || '#0f172a' }); this.props([t]); }),
    ];
  }

  private boxProps(t: Box): any[] {
    const ed = this.ed, U = ed.U;
    const k: any[] = [];
    const role = t.pcRole;
    if (ed.isNode(t)) {
      const depth = ed.depthOf(t);
      k.push(h('h2', {}, depth === 0 ? 'Mind map: main idea' : 'Mind map idea'), h('p', { class: 'tip' }, 'Type to change the words. Press Tab to add a branch, or Enter to add an idea next to this one.'));
      k.push(h('div', { class: 'act wide' },
        h('button', { type: 'button', html: `${ICONS.branch}<span>Add branch</span>`, title: 'Add a branch to this idea (Tab)', onclick: () => this.editNew(ed.addNode(t)) }),
        depth ? h('button', { type: 'button', html: `${ICONS.sibling}<span>Add next to it</span>`, title: 'Add an idea next to this one (Enter)', onclick: () => this.editNew(ed.addSibling(t)) }) : null,
        h('button', { type: 'button', html: `${ICONS.tidy}<span>Tidy the map</span>`, title: 'Spread the whole mind map out evenly', onclick: () => ed.tidy(t) }),
      ));
      if (depth >= 1) k.push(colour('Branch colour', t.pcBranch, c => { this.branchColour(t, c || BRANCH_COLOURS[0]); this.props([t]); }, { list: BRANCH_COLOURS }));
      k.push(h('h3', {}, 'Words'), ...this.textFields(t));
      return k;
    }
    if (role === 'annotation') {
      k.push(h('h2', {}, 'Annotation'), h('p', { class: 'tip' }, 'Double-click to change the words. Drag the label to move it, and drag the dot onto the part of your design it is about.'));
      k.push(colour('Annotation colour', t.pcStroke, c => { ed.setAnnotationColour(t, c || ANNOT_COLOURS[0]); this.props([t]); }, { list: ANNOT_COLOURS }));
      k.push(h('button', { type: 'button', class: 'wide-btn', onclick: () => this.addThing('annotate') }, '+ Add another annotation'));
      k.push(h('button', { type: 'button', class: 'wide-btn', onclick: () => this.howTo('label', true) }, 'How to label'));
      k.push(h('h3', {}, 'Words'), ...this.textFields(t));
      k.push(...this.shapeFields(t, false));
      return k;
    }
    if (role === 'marker') {
      k.push(h('h2', {}, `Number marker ${t.text}`), h('p', { class: 'tip' }, 'Put the number on your design, then explain each number in a key.'));
      k.push(h('button', { type: 'button', class: 'wide-btn', onclick: () => this.addKey() }, '+ Add a key for the numbers'));
      k.push(h('button', { type: 'button', class: 'wide-btn', onclick: () => ed.addMarker() }, '+ Add the next number'));
      k.push(colour('Marker colour', t.pcFill, c => ed.setProp(t, { pcFill: c || ANNOT_COLOURS[0] }), { list: ANNOT_COLOURS }));
      k.push(slider('Size', t.fontSize / U, 12, 80, 1, v => ed.setProp(t, { fontSize: v * U }, false), () => ed.commit()));
      return k;
    }
    if (t.pcShape === 'note') {
      k.push(h('h2', {}, 'Sticky note'), h('p', { class: 'tip' }, 'Double-click to change the words.'));
      k.push(h('div', { class: 'field' }, h('label', {}, 'Note colour'), h('div', { class: 'swatches big' }, NOTE_COLOURS.map(c => h('button', { type: 'button', class: t.pcFill === c ? 'on' : '', style: `background:${c}`, 'aria-label': `Note colour ${c}`, onclick: () => { ed.setProp(t, { pcFill: c }); this.props([t]); } })))));
      k.push(h('h3', {}, 'Words'), ...this.textFields(t));
      return k;
    }
    k.push(h('h2', {}, 'Text'), h('p', { class: 'tip' }, 'Double-click to change the words. Drag the side handles to make it wider or narrower.'));
    k.push(...this.textFields(t));
    k.push(...this.shapeFields(t, true));
    return k;
  }

  private shapeFields(t: Box, withShapes: boolean): any[] {
    const ed = this.ed, U = ed.U;
    const shapes = [{ id: 'none', name: 'None' }, { id: 'rect', name: 'Box' }, { id: 'round', name: 'Rounded' }, { id: 'pill', name: 'Pill' }, { id: 'ellipse', name: 'Oval' }, { id: 'diamond', name: 'Diamond' }, { id: 'note', name: 'Note' }];
    const k: any[] = [h('h3', {}, 'Box around the text')];
    if (withShapes) k.push(chips(shapes, t.pcShape, id => {
      const props: any = { pcShape: id };
      if (id !== 'none' && !t.pcPadF) props.pcPadF = 0.5;
      if (id !== 'none' && !t.pcStrokeW && id !== 'note') { props.pcStrokeW = 2.5 * U; props.pcStroke = t.pcStroke || '#0f172a'; }
      if (id === 'note') { props.pcFill = NOTE_COLOURS[0]; props.pcShadow = true; }
      ed.setProp(t, props); this.props([t]);
    }));
    if (t.pcShape === 'none') return k;
    k.push(colour('Fill', t.pcFill, c => { ed.setProp(t, { pcFill: c || 'transparent' }); this.props([t]); }, { none: true }));
    if (withShapes) k.push(colour('Outline', t.pcStrokeW ? t.pcStroke : '', c => { ed.setProp(t, c ? { pcStroke: c, pcStrokeW: t.pcStrokeW || 2.5 * U } : { pcStrokeW: 0 }); this.props([t]); }, { none: true }));
    k.push(slider('Outline thickness', (t.pcStrokeW || 0) / U, 0, 14, 0.5, v => ed.setProp(t, { pcStrokeW: v * U }, false), () => ed.commit()));
    k.push(slider('Space around the text', (t.pcPadF || 0) * 100, 0, 150, 5, v => ed.setProp(t, { pcPadF: v / 100 }, false), () => ed.commit()));
    k.push(check('Shadow', !!t.pcShadow, v => ed.setProp(t, { pcShadow: v })));
    return k;
  }

  private annotationPartProps(o: any): any[] {
    const ed = this.ed;
    const label = ed.byId(o.pcOwner) as Box | undefined;
    const k: any[] = [h('h2', {}, o instanceof Pin ? 'Annotation dot' : 'Annotation line'), h('p', { class: 'tip' }, 'Drag the dot onto the part of your design that the label is about. The line follows.')];
    if (label instanceof Box) {
      k.push(colour('Annotation colour', label.pcStroke, c => { ed.setAnnotationColour(label, c || ANNOT_COLOURS[0]); this.props([o]); }, { list: ANNOT_COLOURS }));
      k.push(h('button', { type: 'button', class: 'wide-btn', onclick: () => ed.select(label) }, 'Select the label'));
    }
    if (o instanceof Connector) k.push(chips([{ id: 'straight', name: 'Straight' }, { id: 'curved', name: 'Curved' }, { id: 'elbow', name: 'Elbow' }], o.pcCurve, id => { ed.setProp(o, { pcCurve: id }); this.props([o]); }));
    return k;
  }

  private frameProps(f: PicFrame): any[] {
    const ed = this.ed, U = ed.U;
    const k: any[] = [h('h2', {}, f.pcAsset ? 'Picture' : 'Picture frame')];
    if (!f.pcAsset) {
      k.push(h('p', { class: 'tip' }, 'Add a picture or a photo of your sketch. You can also drag a picture from your computer onto the frame.'));
      k.push(h('button', { type: 'button', class: 'wide-btn primary', onclick: () => this.choosePicture(f) }, 'Add a picture…'));
    } else {
      const adj = ed.adjusting === f;
      k.push(h('button', { type: 'button', class: `wide-btn ${adj ? 'primary' : ''}`, onclick: () => (adj ? ed.endAdjust() : ed.startAdjust(f)) }, adj ? 'Done moving the picture' : 'Move or zoom the picture inside'));
      k.push(slider('Zoom inside the frame', f.pcZoom * 100, 100, 600, 5, v => ed.setPictureZoom(f, v / 100), undefined, v => `${Math.round(v)}%`));
      k.push(check('Make my sketch clearer (whiter paper, darker lines)', !!f.pcClean, v => ed.setProp(f, { pcClean: v })));
      k.push(h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => this.choosePicture(f) }, 'Replace…'),
        h('button', { type: 'button', onclick: () => ed.removePicture(f) }, 'Remove picture'),
      ));
      k.push(h('button', { type: 'button', class: 'wide-btn', onclick: () => this.addThing('annotate') }, '+ Annotate this picture'));
    }
    k.push(h('h3', {}, 'Frame'));
    k.push(slider('Round corners', (f.pcRadius || 0) / U, 0, 80, 1, v => ed.setProp(f, { pcRadius: v * U }, false), () => ed.commit()));
    k.push(colour('Border', f.strokeWidth ? (f.stroke as string) : '', c => { ed.setProp(f, c ? { stroke: c, strokeWidth: f.strokeWidth || 3 * U } : { strokeWidth: 0, stroke: '' }); this.props([f]); }, { none: true }));
    if (f.strokeWidth) k.push(slider('Border thickness', f.strokeWidth / U, 1, 20, 0.5, v => ed.setProp(f, { strokeWidth: v * U }, false), () => ed.commit()));
    k.push(slider('Turn', Math.round((((f.angle || 0) + 180) % 360) - 180), -180, 180, 1, v => { f.rotate(v); f.setCoords(); ed.updateConnectors(new Set([f])); }, () => ed.commit(), v => `${Math.round(v)}°`));
    return k;
  }

  private swatchProps(s: Swatch): any[] {
    const ed = this.ed;
    const name = h('input', { type: 'text', value: s.pcName || '', placeholder: 'For example: Sky blue', 'aria-label': 'Colour name', maxlength: '30' }) as HTMLInputElement;
    name.addEventListener('input', () => ed.setProp(s, { pcName: name.value }, false));
    name.addEventListener('change', () => ed.commit());
    return [
      h('h2', {}, 'Colour swatch'), h('p', { class: 'tip' }, 'Pick the colour. Its colour code shows underneath so you can use it again in your software.'),
      colour('Colour', s.fill as string, c => { ed.setProp(s, { fill: c || '#ffffff' }); this.props([s]); }),
      h('div', { class: 'field' }, h('label', {}, 'Name (optional)'), name),
      h('button', { type: 'button', class: 'wide-btn', onclick: () => ed.addSwatch(s.fill as string, undefined, '') }, '+ Add another swatch'),
    ];
  }

  private connectorProps(c: Connector): any[] {
    const ed = this.ed, U = ed.U;
    const heads = [{ id: 'none', name: 'None' }, { id: 'arrow', name: 'Arrow' }, { id: 'dot', name: 'Dot' }];
    const joined = !!(c.pcFrom || c.pcTo);
    return [
      h('h2', {}, joined ? 'Joining line' : 'Line'),
      h('p', { class: 'tip' }, joined ? 'This line is joined, so it follows the things it joins. Drag an end onto something else to join it there.' : 'Drag the round ends to move them. Drop an end on a box or picture to join it.'),
      h('h3', {}, 'Line shape'),
      chips([{ id: 'straight', name: 'Straight' }, { id: 'curved', name: 'Curved' }, { id: 'elbow', name: 'Elbow' }], c.pcCurve, id => { ed.setProp(c, { pcCurve: id }); this.props([c]); }),
      h('h3', {}, 'Start'), chips(heads, c.pcHeadA, id => { ed.setProp(c, { pcHeadA: id }); this.props([c]); }),
      h('h3', {}, 'End'), chips(heads, c.pcHeadB, id => { ed.setProp(c, { pcHeadB: id }); this.props([c]); }),
      colour('Colour', c.stroke as string, v => { ed.setProp(c, { stroke: v || '#0f172a' }); this.props([c]); }),
      slider('Thickness', (c.strokeWidth || 1) / U, 1, 20, 0.5, v => ed.setProp(c, { strokeWidth: v * U, strokeDashArray: c.strokeDashArray ? [3 * v * U, 2.5 * v * U] : null }, false), () => ed.commit()),
      check('Dashed', !!c.strokeDashArray, v => ed.setProp(c, { strokeDashArray: v ? [3 * c.strokeWidth, 2.5 * c.strokeWidth] : null })),
    ];
  }

  private shapeProps(o: any): any[] {
    const ed = this.ed, U = ed.U;
    const sw = o.strokeWidth || 0;
    return [
      h('h2', {}, 'Shape'),
      colour('Fill', o.fill, c => { ed.setProp(o, { fill: c || 'transparent' }); this.props([o]); }, { none: true }),
      colour('Outline', sw ? o.stroke : '', c => { ed.setProp(o, c ? { stroke: c, strokeWidth: sw || 5 * U } : { strokeWidth: 0 }); this.props([o]); }, { none: true }),
      slider('Outline thickness', sw / U, 0, 30, 0.5, v => ed.setProp(o, { strokeWidth: v * U, strokeDashArray: o.strokeDashArray ? [3 * v * U, 2 * v * U] : null }, false), () => ed.commit()),
      check('Dashed outline', !!o.strokeDashArray, v => ed.setProp(o, { strokeDashArray: v ? [3 * (o.strokeWidth || U), 2 * (o.strokeWidth || U)] : null })),
      slider('See-through', Math.round((1 - (o.opacity ?? 1)) * 100), 0, 90, 5, v => ed.setProp(o, { opacity: 1 - v / 100 }, false), () => ed.commit(), v => `${Math.round(v)}%`),
    ];
  }

  /** Change the colour of a mind-map branch (this idea, everything off it, and their lines). */
  private branchColour(n: Box, c: string) {
    const ed = this.ed;
    const all = new Set<Box>([n]);
    const walk = (x: Box) => ed.childrenOf(x).forEach(k => { if (!all.has(k)) { all.add(k); walk(k); } });
    walk(n);
    const ids = new Set([...all].map(x => x.pcId));
    for (const x of all) {
      x.set({ pcBranch: c });
      if (ed.depthOf(x) === 1) x.set({ pcFill: c }); else x.set({ pcStroke: c });
      x.dirty = true;
    }
    for (const l of ed.connectors()) if (ids.has(l.pcTo) && (ids.has(l.pcFrom) || l.pcFrom === n.pcParent)) l.set({ stroke: c, dirty: true } as any);
    ed.canvas.requestRenderAll();
    ed.commit();
  }

  private addKey() {
    const ed = this.ed;
    const n = ed.nextMarker() - 1;
    const lines = Array.from({ length: Math.max(1, n) }, (_, i) => `${i + 1}  `).join('\n');
    const b = ed.addBox('text', undefined, `Key\n${lines}`, { width: 380 * ed.U, pcShape: 'rect', pcFill: '#ffffff', pcStroke: '#94a3b8', pcStrokeW: 2 * ed.U, pcPadF: 0.6, lineHeight: 1.4 });
    b.setSelectionStyles({ fontWeight: 'bold' }, 0, 3);
    ed.canvas.requestRenderAll();
    toast('Double-click the key to write what each number shows.');
  }

  // ---- pages strip ---------------------------------------------------------------------------
  pages() {
    const ed = this.ed;
    const list = $('#page-list');
    const hgt = 58;
    list.replaceChildren(...ed.doc.pages.map((pg, i) => h('button', {
      type: 'button', role: 'listitem', class: `pg ${i === ed.current ? 'on' : ''}`, title: `Page ${i + 1}`, 'aria-current': i === ed.current ? 'page' : null,
      onclick: () => ed.goToPage(i),
    }, pg.thumb ? h('img', { src: pg.thumb, alt: '', style: `height:${hgt}px` }) : h('div', { class: 'pg-blank', style: `width:${Math.round((hgt * ed.size.w) / ed.size.h)}px;height:${hgt}px` }), `Page ${i + 1}`)));
    ($('#pg-del') as HTMLButtonElement).disabled = ed.doc.pages.length < 2;
    ($('#pg-left') as HTMLButtonElement).disabled = ed.current === 0;
    ($('#pg-right') as HTMLButtonElement).disabled = ed.current >= ed.doc.pages.length - 1;
    ($('#title') as HTMLInputElement).value = ed.doc.title;
    const nt = nextPageTpl(ed.page?.tpl);
    $('#pg-add').textContent = nt ? '+ Next storyboard page' : '+ Add page';
    this.undoState();
    if (!ed.canvas.getActiveObjects().length) this.props([]);
  }
  async addPage(tplId?: string) {
    const ed = this.ed;
    if (!tplId) {
      const nt = nextPageTpl(ed.page?.tpl);
      if (nt) await ed.addPage('template', e => buildTemplate(e, 'storyboard', { shots: nt.n, start: nt.start }), nt);
      else await ed.addPage('blank');
      return;
    }
    if (tplId === 'blank') { await ed.addPage('blank'); return; }
    let shots = 6;
    if (tplId === 'storyboard') {
      // Carry on the shot numbers from the last storyboard page.
      let start = 1;
      for (const p of ed.doc.pages) if (p.tpl?.id === 'storyboard') { start = Math.max(start, (p.tpl.start || 1) + (p.tpl.n || 6)); shots = p.tpl.n || 6; }
      const tpl: PageTpl = { id: 'storyboard', n: shots, start };
      await ed.addPage('template', e => buildTemplate(e, 'storyboard', { shots, start }), tpl);
      return;
    }
    await ed.addPage('template', e => buildTemplate(e, tplId), { id: tplId });
    const t = TEMPLATES.find(x => x.id === tplId);
    if (!this.howTo(tplId) && t?.tip) toast(t.tip, 'info', 8000);
  }

  // ---- start screen ---------------------------------------------------------------------------
  async welcome(closable = false) {
    const ed = this.ed, dlg = $('#welcome') as HTMLDialogElement;
    const rec = await io.recoveryInfo();
    const when = rec ? new Date(rec.savedAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    let pick: Template = TEMPLATES[1];
    let sizeId = 'a4l';
    let shots = 6;
    const opts = h('div', { class: 'wel-opts' });
    const cards = h('div', { class: 'tpls' });
    const go = h('button', { type: 'button', class: 'primary big', autofocus: true });
    const okToLose = () => !(io.hasUnsaved() && closable) || confirm('Start a new plan? Your plan is kept as a recovery copy until you change the new one, but save it first if you want to keep it.');
    const start = async (asset?: Asset) => {
      dlg.close();
      io.markSaved();
      $('#toasts').replaceChildren();
      // A new plan keeps only its own pictures.
      if (asset) removeUnused(new Set([asset.id])); else clearAssets();
      const tpl: PageTpl | undefined = pick.id === 'storyboard' ? { id: 'storyboard', n: shots, start: 1 } : pick.id === 'blank' ? undefined : { id: pick.id };
      await ed.newDoc(pick.title, sizeId, e => buildTemplate(e, pick.id, { shots, start: 1, asset }), tpl);
      this.after();
      if (!this.howTo(pick.id) && pick.tip) toast(pick.tip, 'info', 9000);
    };
    const concNo = h('button', { type: 'button', class: 'link', onclick: () => { if (okToLose()) start(); } }, 'or start without a photo');
    const draw = () => {
      concNo.hidden = pick.id !== 'concept';
      cards.replaceChildren(...TEMPLATES.map(t => h('button', {
        type: 'button', class: `tile tpl ${t.id === pick.id ? 'on' : ''}`, 'aria-pressed': String(t.id === pick.id),
        onclick: () => { pick = t; sizeId = t.size; draw(); }, ondblclick: () => go.click(),
      }, h('span', { class: 'tpl-ic', html: ICONS[t.icon] }), h('strong', {}, t.name), h('span', {}, t.desc))));
      const k: any[] = [h('div', { class: 'opt' }, h('span', { class: 'opt-l' }, 'Page size'), chips(PAGE_SIZES.map(s => ({ id: s.id, name: s.name })), sizeId, id => { sizeId = id; draw(); }))];
      if (pick.id === 'storyboard') k.push(h('div', { class: 'opt' }, h('span', { class: 'opt-l' }, 'Shots on each page'), chips([{ id: '4', name: '4 (big)' }, { id: '6', name: '6' }, { id: '9', name: '9 (small)' }], String(shots), id => { shots = +id; draw(); })));
      opts.replaceChildren(...k);
      go.textContent = pick.id === 'concept' ? 'Choose a photo of my sketch…' : `Start my ${pick.name.toLowerCase()}`;
    };
    go.onclick = () => {
      if (!okToLose()) return;
      if (pick.id === 'concept') {
        this.choosePicture(null, a => { if (a) start(a); });
        return;
      }
      start();
    };
    draw();
    const kids: any[] = [
      h('div', { class: 'wel-head' }, h('img', { src: './favicon.svg', alt: '', width: '58', height: '58' }), h('div', {}, h('h1', { id: 'welcome-title' }, 'PlanCraft'), h('p', {}, 'Storyboards, mood boards, visualisation diagrams, concept designs and mind maps. Free, in your browser. Nothing is uploaded.'))),
      h('h2', {}, 'What are you planning?'),
      cards, opts,
      h('div', { class: 'wel-go' }, go, concNo),
    ];
    if (rec) kids.push(h('div', { class: 'recover' }, rec.thumb ? h('img', { src: rec.thumb, alt: '' }) : null,
      h('div', { style: 'flex:1' }, h('strong', {}, 'Carry on with my last plan'), h('p', {}, `"${rec.title}", ${rec.pages} page${rec.pages > 1 ? 's' : ''}, last changed ${when} on this computer.`)),
      h('button', { type: 'button', onclick: async () => { if (!okToLose()) return; dlg.close(); const doc = await io.readRecovery(); if (doc) { await ed.openDoc(doc); io.markSaved(); this.after(); } } }, 'Carry on')));
    kids.push(h('div', { class: 'wel-actions' },
      h('button', { type: 'button', onclick: () => ($('#file-plan') as HTMLInputElement).click() }, 'Open my plan (.plancraft)…'),
      h('button', { type: 'button', onclick: () => { dlg.close(); ($('#help') as HTMLDetailsElement).open = true; } }, 'How it works'),
      closable ? h('button', { type: 'button', onclick: () => dlg.close() }, 'Back to my plan') : null,
    ));
    dlg.replaceChildren(h('div', { class: 'wel' }, kids));
    dlg.oncancel = e => { if (!closable) e.preventDefault(); };
    if (!dlg.open) dlg.showModal();
  }

  async openFile(f: File) {
    if (io.hasUnsaved() && !($('#welcome') as HTMLDialogElement).open && !confirm(`Open "${f.name}"? Save your plan first if you want to keep it.`)) return;
    try {
      const doc = await io.readPlan(f);
      ($('#welcome') as HTMLDialogElement).close();
      await this.ed.openDoc(doc);
      io.markSaved();
      this.after();
      toast(`Opened "${doc.title}".`);
    } catch (e: any) { toast(e?.message || String(e), 'error'); }
  }

  after() {
    ($('#title') as HTMLInputElement).value = this.ed.doc.title;
    this.ed.setTool('select');
    this.pages(); this.props([]); this.undoState();
  }

  // ---- keyboard ---------------------------------------------------------------------------------
  keys() {
    const ed = this.ed;
    const field = () => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || (a.tagName === 'TEXTAREA' && !a.hasAttribute('data-fabric')) || a.isContentEditable); };
    const editing = () => { const o = ed.canvas.getActiveObject() as any; return o?.isEditing ? (o as Box) : null; };
    const blocked = () => ($('#welcome') as HTMLDialogElement).open || ($('#howto') as HTMLDialogElement).open;
    document.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); $('#btn-save').click(); return; }
      if (blocked()) return;
      const ed0 = editing();
      if (ed0) {
        // Mind maps: Tab adds a branch, Enter finishes typing.
        if (ed.isNode(ed0) && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
          e.preventDefault(); e.stopPropagation();
          ed0.exitEditing();
          if (e.key === 'Tab') this.editNew(ed.addNode(ed0)); else ed.select(ed0);
        }
        return;
      }
      if (field() && (e.target as HTMLElement)?.tagName !== 'TEXTAREA') return;
      if (field()) return;
      const sel = ed.canvas.getActiveObject();
      if (e.key === 'Escape') {
        $('#flyout').hidden = true;
        if (ed.adjusting) ed.endAdjust(); else if (ed.tool !== 'select') ed.setTool('select'); else { ed.canvas.discardActiveObject(); ed.canvas.requestRenderAll(); }
        return;
      }
      if (e.key === ' ' && !ed.spaceDown) { ed.spaceDown = true; ed.canvas.defaultCursor = 'grab'; e.preventDefault(); return; }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? ed.redo() : ed.undo()).then(() => this.undoState()); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); ed.redo().then(() => this.undoState()); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); ed.duplicate(); return; }
      // Copy / cut also go through the copy and cut events below, which put a PlanCraft marker on the computer's clipboard.
      if (mod && e.key.toLowerCase() === 'c') { ed.copy(); return; }
      if (mod && e.key.toLowerCase() === 'x') { if (ed.copy()) setTimeout(() => ed.deleteSelected(), 0); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); ed.selectAll(); return; }
      if (mod) return;
      if (e.key === 'Tab' && ed.isNode(sel)) { e.preventDefault(); this.editNew(ed.addNode(sel)); return; }
      if (e.key === 'Enter' && ed.isNode(sel)) { e.preventDefault(); this.editNew(ed.addSibling(sel)); return; }
      if (e.key === 'Enter' && sel instanceof Box) { e.preventDefault(); sel.enterEditing(); sel.selectAll(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { if (sel) { e.preventDefault(); ed.deleteSelected(); } return; }
      const step = e.shiftKey ? 20 : 2;
      if (e.key.startsWith('Arrow') && sel) {
        e.preventDefault();
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        ed.nudge(dx * ed.U, dy * ed.U);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'v') ed.setTool('select');
      else if (k === 'h') ed.setTool('hand');
      else if (k === 'j') ed.setTool(ed.tool === 'connect' ? 'select' : 'connect');
    }, true);
    document.addEventListener('keyup', e => { if (e.key === ' ' && ed.spaceDown) { ed.spaceDown = false; ed.canvas.defaultCursor = ed.tool === 'hand' ? 'grab' : 'default'; } });
    // Copying things on the page puts a marker on the computer's clipboard. Then Ctrl+V knows the newest copy
    // came from PlanCraft, and doesn't paste an older screenshot that was still on the clipboard.
    let clipMark = '';
    const onCopy = (e: ClipboardEvent) => {
      if (blocked() || editing() || field() || !ed.canvas.getActiveObjects().length) return;
      clipMark = `PlanCraft copy ${Date.now()}`;
      e.clipboardData?.setData('text/plain', clipMark);
      e.preventDefault();
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', async e => {
      if (blocked() || editing() || field()) return;
      const text = e.clipboardData?.getData('text/plain') || '';
      const ours = !!clipMark && text === clipMark;
      const files = ours ? [] : [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
      if (files.length) { e.preventDefault(); await ed.placePictures(files); return; }
      if (await ed.paste()) e.preventDefault();
    });
  }

  // ---- "how to" popups ----------------------------------------------------------------------
  /** Show how to use a template's labels (once, unless asked for). Returns true if it was shown. */
  private howToShown = new Set<string>();
  howTo(id: string, force = false, then?: () => void): boolean {
    const key = id === 'visual' || id === 'concept' ? 'label' : id;
    const steps: Record<string, { title: string; pic?: string; items: string[] }> = {
      label: {
        title: 'How to label your design',
        pic: `<svg viewBox="0 0 300 120" width="300" height="120" aria-hidden="true"><rect x="8" y="14" width="120" height="92" rx="8" fill="#eef1f6" stroke="#94a3b8" stroke-dasharray="5 4"/><path d="M24 92c16-30 30-44 46-30s26-28 44-34" fill="none" stroke="#64748b" stroke-width="3" stroke-linecap="round"/><line x1="92" y1="52" x2="186" y2="34" stroke="#e11d48" stroke-width="2.5"/><circle cx="92" cy="52" r="7" fill="#e11d48" stroke="#fff" stroke-width="2.5"/><rect x="186" y="20" width="104" height="30" rx="8" fill="#fff" stroke="#e11d48" stroke-width="2.5"/><text x="238" y="40" text-anchor="middle" font-size="13" fill="#94a3b8" font-family="Lexend, sans-serif">Type a label</text><path d="M84 74l-8 14m8-14 14 4" stroke="#4338ca" stroke-width="2" fill="none" stroke-linecap="round"/><text x="96" y="104" font-size="11" fill="#4338ca" font-family="Lexend, sans-serif">drag the dot</text></svg>`,
        items: [
          'Click a label and type. The grey words disappear when you type, and they are never printed.',
          'Drag the <strong>red dot</strong> onto the part of your design that the label is about. The line follows it.',
          'Drag the label itself to a clear space, so the lines do not cross.',
          'Need another label? Click <strong>Annotate</strong> on the left. Don\'t need one? Click it and press <kbd>Delete</kbd>.',
          'Change the colour of a label, its line and its dot on the right.',
        ],
      },
      storyboard: {
        title: 'How to fill in your storyboard',
        items: [
          '<strong>Double-click</strong> a frame to add your sketch, or a photo of a sketch you drew on paper.',
          'Click the box under a frame and type your notes for that shot. Press <kbd>Esc</kbd> when you have finished.',
          'Need more shots? Click <strong>Next storyboard page</strong> at the bottom.',
          '<strong>Remember</strong> to add the essential components that a storyboard needs.',
        ],
      },
      mood: {
        title: 'How to make your mood board',
        items: [
          'Drag pictures from your computer onto the frames, or click a frame and choose <strong>Add a picture</strong>.',
          'Click a colour swatch to change its colour. Its colour code shows underneath.',
          'Click a keyword or the subtitle and type. Grey words are only on screen and are never printed.',
          'Don\'t need something? Click it and press <kbd>Delete</kbd>. Add more with the buttons on the left.',
        ],
      },
    };
    const info = steps[key];
    if (!info) return false;
    const store = `plancraft-howto-${key}`;
    // Shown by itself at most once per visit (and never again after "Don't show this again").
    if (!force) { if (this.howToShown.has(key)) return false; try { if (localStorage.getItem(store)) return false; } catch { /* private browsing */ } }
    this.howToShown.add(key);
    const dlg = $('#howto') as HTMLDialogElement;
    const never = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const close = () => { if (never.checked) { try { localStorage.setItem(store, '1'); } catch { /* ignore */ } } if (dlg.open) dlg.close(); then?.(); then = undefined; };
    dlg.replaceChildren(h('div', { class: 'howto' },
      h('h2', {}, info.title),
      info.pic ? h('div', { class: 'howto-pic', html: info.pic }) : null,
      h('ol', {}, info.items.map(t => h('li', { html: t }))),
      h('p', { class: 'own' }, 'Use your own words and your own ideas.'),
      h('div', { class: 'howto-foot' },
        h('label', { class: 'row check' }, never, "Don't show this again"),
        h('button', { type: 'button', class: 'primary', autofocus: true, onclick: close }, 'Got it'),
      ),
    ));
    dlg.oncancel = () => close();
    if (!dlg.open) dlg.showModal();
    return true;
  }

  // ---- help and recovery ---------------------------------------------------------------------
  helpText() {
    const sec = (title: string, body: string, open = false) => `<details${open ? ' open' : ''}><summary>${title}</summary>${body}</details>`;
    $('#help-content').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-howto]'); if (b) { ($('#help') as HTMLDetailsElement).open = false; this.howTo(b.dataset.howto!, true); } });
    $('#help-content').innerHTML = `
      <h2>How to use PlanCraft</h2>
      ${sec('1. Start a plan', '<p>On the start screen, pick what you are planning: a <strong>storyboard</strong>, <strong>mood board</strong>, <strong>visualisation diagram</strong>, <strong>concept design</strong>, <strong>mind map</strong> or a blank page. Everything on the template can be moved, changed or deleted.</p>', true)}
      ${sec('2. Pictures and sketches', '<p>Draw your sketch on paper and take a photo of it. Then click <strong>Picture</strong>, drag the photo onto the page, or paste it with <kbd>Ctrl</kbd>+<kbd>V</kbd>.</p><p>Drop a picture on a <strong>frame</strong> to fill it. <strong>Double-click</strong> a picture in a frame to move or zoom it inside. Tick <em>Make my sketch clearer</em> to whiten the paper and darken the lines of a photo of a sketch.</p>')}
      ${sec('3. Annotate', '<p>Click <strong>Annotate</strong> to add a label joined to a dot. Type the label, then drag the <strong>dot</strong> onto the part of your design it is about. The line follows when you move either end.</p><p>Empty labels show grey words such as <em>Type a label</em>. These are only on screen: they are never saved in a picture or PDF.</p><p><button type="button" data-howto="label">Show me how to label</button></p><p><strong>Number</strong> adds 1, 2, 3 markers if you would rather explain everything in a key.</p>')}
      ${sec('4. Mind maps', '<p>Click <strong>Mind map</strong> and type your main idea. With an idea selected, press <kbd>Tab</kbd> to add a branch, or <kbd>Enter</kbd> to add an idea next to it. Type straight away to change the words.</p><p><strong>Tidy the map</strong> spreads everything out evenly. Each main branch has its own colour.</p>')}
      ${sec('5. Storyboards', '<p>Add a sketch or photo to each frame, then click the box underneath and type your notes for that shot. Add more pages with <em>Next storyboard page</em> at the bottom.</p>')}
      ${sec('6. Mood boards', '<p>Drop pictures onto the frames. Click a <strong>colour swatch</strong> to change its colour: the colour code shows underneath. Change the font samples and keywords to suit your theme.</p>')}
      ${sec('7. Text, notes, shapes and arrows', '<p><strong>Text</strong> has titles, headings, text and handwriting. <strong>Sticky note</strong> adds a coloured note. <strong>Shapes</strong> and <strong>Lines</strong> add boxes, circles and arrows.</p><p><strong>Join</strong> draws an arrow from one thing to another. It stays joined when you move them, which is good for flow charts.</p><p>Select something to change its colours, font and size on the right.</p>')}
      ${sec('8. Pages', '<p>Use the strip at the bottom to add, copy, move and delete pages. <em>Add a template page</em> puts a storyboard, mood board or mind map in the same file, so your whole plan is together.</p>')}
      ${sec('9. Save, export and print', '<p><strong>Save</strong> downloads a <code>.plancraft</code> file with everything in it, pictures too. Open it next lesson with <em>New / open</em>.</p><p><strong>Export PNG</strong> makes a picture of this page for your portfolio. <em>Other exports</em> makes a PDF of every page (to print) or JPG pictures.</p>')}
      ${sec('Keyboard shortcuts', '<ul><li><kbd>Ctrl</kbd>+<kbd>Z</kbd> undo, <kbd>Ctrl</kbd>+<kbd>Y</kbd> redo</li><li><kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate, <kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd> copy, cut and paste</li><li><kbd>Delete</kbd> delete, arrow keys nudge (hold <kbd>Shift</kbd> for bigger steps)</li><li><kbd>Tab</kbd> / <kbd>Enter</kbd> add mind-map ideas</li><li><kbd>V</kbd> select, <kbd>H</kbd> or hold <kbd>Space</kbd> to move around the page, <kbd>J</kbd> join things</li><li><kbd>Ctrl</kbd>+scroll zooms the page, <kbd>Esc</kbd> deselects</li><li><kbd>Ctrl</kbd>+<kbd>S</kbd> save</li></ul>')}
      ${sec('Something went wrong', '<p><strong>Lost your work?</strong> Open PlanCraft again on the same computer and browser and choose <em>Carry on with my last plan</em>. See Recovery.</p><p><strong>A photo will not open?</strong> iPhone HEIC photos must be changed to JPG first. Very big pictures are made smaller automatically.</p><p><strong>Text in the wrong font?</strong> Fonts download the first time you use them. Wait a moment.</p>')}
      ${sec('About PlanCraft', '<p>PlanCraft is a free planning tool made for <a href="https://imediagenius.co.uk/tools/index.html" target="_blank" rel="noopener">iMedia Genius</a>. It runs in your browser: your pictures are never uploaded.</p><p>Made with <a href="https://fabricjs.com" target="_blank" rel="noopener">Fabric.js</a> (MIT), <a href="https://github.com/parallax/jsPDF" target="_blank" rel="noopener">jsPDF</a> (MIT) and <a href="https://stuk.github.io/jszip/" target="_blank" rel="noopener">JSZip</a> (MIT). Fonts from the school font library (SIL Open Font Licence and similar; each licence is in <a href="./school-fonts/" target="_blank" rel="noopener">school-fonts</a>). <a href="./licences.txt" target="_blank" rel="noopener">Licences</a>.</p>')}
    `;
  }

  recoveryText() {
    $('#recovery-content').innerHTML = `
      <h2>If the browser crashes</h2>
      <p>PlanCraft keeps a copy of your plan, pictures included, in this browser a few seconds after every change. Open PlanCraft again on the <strong>same computer and browser</strong> and choose <em>Carry on with my last plan</em>.</p>
      <p>This copy is not online. Private browsing or a school clean-up can erase it, and starting a new plan replaces it.</p>
      <h2>Keep your own copy</h2>
      <p><strong>Save</strong> downloads a <code>.plancraft</code> file with everything in it. Save it in your work folder at the end of each lesson.</p>
      <p><button type="button" id="rec-clear">Delete the recovery copy on this computer</button></p>`;
    $('#rec-clear').onclick = async () => { if (confirm('Delete the recovery copy kept in this browser? Your saved .plancraft files are not affected.')) { await io.clearRecovery(); toast('Recovery copy deleted.'); } };
  }
}
