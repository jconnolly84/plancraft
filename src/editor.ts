// The editor: one fabric canvas showing the current page, the list of pages, undo/redo, zoom and
// panning, adding things, joined lines that follow what they join, mind maps, pictures (with
// cropping inside frames), snapping and drag-and-drop.

import { Canvas, Rect, Ellipse, Triangle, Polygon, Point, util, FabricObject, ActiveSelection, Shadow, StaticCanvas } from 'fabric';
import { Box, PicFrame, Swatch, Pin, Connector, edgePoint, renderState, type BoxShape, type Curve, type Head } from './objects';
import { importPicture, getAsset, type Asset } from './assets';
import { ensureFont, ensureFonts, fontsIn, onFontLoaded, TITLE_FONT, TEXT_FONT, HAND_FONT } from './fonts';
import { newId, clamp } from './util';

export type PageSize = { id: string; name: string; w: number; h: number; pdf: string | [number, number] };
export const PAGE_SIZES: PageSize[] = [
  { id: 'a4l', name: 'A4 landscape', w: 1754, h: 1240, pdf: 'a4' },
  { id: 'a4p', name: 'A4 portrait', w: 1240, h: 1754, pdf: 'a4' },
  { id: 'a3l', name: 'A3 landscape', w: 2480, h: 1754, pdf: 'a3' },
  { id: 'wide', name: 'Widescreen (16:9)', w: 1920, h: 1080, pdf: [338.7, 190.5] },
  { id: 'board', name: 'Big whiteboard', w: 3000, h: 2000, pdf: [420, 280] },
];
export const pageSize = (id: string) => PAGE_SIZES.find(s => s.id === id) || PAGE_SIZES[0];

export type PageTpl = { id: string; n?: number; start?: number };
export type Page = { id: string; json: any; bg: string; tpl?: PageTpl; thumb?: string };
export type Doc = { title: string; sizeId: string; pages: Page[]; grid?: boolean };

export const BRANCH_COLOURS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
export const NOTE_COLOURS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#fed7aa', '#e9d5ff'];
const ANNOT = '#e11d48';

class PCanvas extends Canvas {}
// Clicks on lines only count near the line itself (not anywhere in its bounding box).
const baseHit = (Canvas.prototype as any)._pointIsInObjectSelectionArea;
(PCanvas.prototype as any)._pointIsInObjectSelectionArea = function (this: PCanvas, obj: any, point: Point) {
  if (obj instanceof Connector) return obj.pcHit(point, 7 / this.getZoom());
  return baseHit.call(this, obj, point);
};

class PageBg extends Rect {
  pcGrid = 0;
  _render(ctx: CanvasRenderingContext2D) {
    super._render(ctx);
    if (!this.pcGrid || renderState.exporting) return;
    const w = this.width, h = this.height, g = this.pcGrid;
    ctx.save();
    ctx.strokeStyle = 'rgba(100,116,139,0.18)';
    ctx.lineWidth = 1 / (this.canvas?.getZoom() || 1);
    ctx.beginPath();
    for (let x = g; x < w; x += g) { ctx.moveTo(-w / 2 + x, -h / 2); ctx.lineTo(-w / 2 + x, h / 2); }
    for (let y = g; y < h; y += g) { ctx.moveTo(-w / 2, -h / 2 + y); ctx.lineTo(w / 2, -h / 2 + y); }
    ctx.stroke();
    ctx.restore();
  }
}

export type BoxKind = 'title' | 'heading' | 'text' | 'note' | 'label' | 'hand' | 'marker' | 'flow';
export type ShapeKind = 'rect' | 'round' | 'circle' | 'triangle' | 'diamond';

export class Editor {
  canvas!: PCanvas;
  host!: HTMLElement;
  doc: Doc = { title: 'My plan', sizeId: 'a4l', pages: [] };
  current = 0;
  size: PageSize = PAGE_SIZES[0];
  pageBg!: PageBg;
  loading = false;
  tool: 'select' | 'connect' | 'hand' = 'select';
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private last = '';
  adjusting: PicFrame | null = null;
  private drag: { start: Point; panX: number; panY: number } | null = null;
  private panDrag: { x: number; y: number } | null = null;
  spaceDown = false;
  private guides: { x?: number; y?: number }[] = [];
  private clip: any[] | null = null;
  private linkFrom: { obj: FabricObject; start: Point; now: Point } | null = null;
  // Called by the UI.
  onSelection: (objs: FabricObject[]) => void = () => {};
  onChange: () => void = () => {};
  onPages: () => void = () => {};
  onMessage: (msg: string, kind?: 'error' | 'info') => void = () => {};
  onAdjust: (f: PicFrame | null) => void = () => {};
  onZoom: () => void = () => {};
  onTool: (t: string) => void = () => {};
  onFrameWantsPicture: (f: PicFrame) => void = () => {};

  /** Size unit: 1 on an A4 page, bigger on bigger pages. */
  get U() { return Math.min(this.size.w, this.size.h) / 1240; }

  mount(host: HTMLElement, el: HTMLCanvasElement) {
    this.host = host;
    this.canvas = new PCanvas(el, {
      preserveObjectStacking: true, selection: true, controlsAboveOverlay: true, fireRightClick: false,
      selectionColor: 'rgba(61,139,255,0.12)', selectionBorderColor: '#3d8bff', uniformScaling: true, targetFindTolerance: 4,
    });
    FabricObject.ownDefaults.borderColor = '#3d8bff';
    FabricObject.ownDefaults.cornerColor = '#ffffff';
    FabricObject.ownDefaults.cornerStrokeColor = '#3d8bff';
    FabricObject.ownDefaults.cornerStyle = 'circle';
    FabricObject.ownDefaults.transparentCorners = false;
    FabricObject.ownDefaults.cornerSize = 12;
    FabricObject.ownDefaults.touchCornerSize = 28;
    FabricObject.ownDefaults.borderScaleFactor = 1.5;
    const c = this.canvas;
    const sel = () => this.onSelection(c.getActiveObjects());
    c.on('selection:created', sel);
    c.on('selection:updated', sel);
    c.on('selection:cleared', () => { if (this.adjusting && !this.drag) this.endAdjust(); sel(); });
    c.on('object:modified', (e: any) => { this.normalise(e.target); this.updateConnectors(); this.commit(); sel(); });
    c.on('text:editing:exited', (e: any) => { const t = e.target; if (t instanceof Box) { t.fit(); this.syncPad(t); } this.updateConnectors(); this.commit(); });
    c.on('text:changed', (e: any) => { const t = e.target; if (t instanceof Box) { t.fit(); this.syncPad(t); } this.updateConnectors(this.moving(t)); });
    c.on('object:moving', (e: any) => { this.snap(e.target); this.updateConnectors(this.moving(e.target)); });
    for (const ev of ['object:scaling', 'object:resizing', 'object:rotating', 'object:skewing'] as const) c.on(ev as any, (e: any) => { if (e.target instanceof Box) this.syncPad(e.target); this.updateConnectors(this.moving(e.target)); });
    c.on('mouse:up', () => {
      if (this.guides.length) { this.guides = []; c.requestRenderAll(); }
      const a = c.getActiveObject();
      if (a instanceof Connector && a.pcDragEnd) { this.attachEnd(a, a.pcDragEnd); a.pcDragEnd = ''; this.commit(); }
    });
    c.on('after:render', () => this.drawOverlay());
    c.on('mouse:dblclick', (e: any) => {
      const t = e.target;
      if (t instanceof PicFrame) { t.pcAsset ? this.startAdjust(t) : this.onFrameWantsPicture(t); }
      else if (!t && this.tool === 'select') {
        // Double-click on an empty part of the page: add a text box there.
        const p = e.scenePoint as Point;
        if (p.x >= 0 && p.y >= 0 && p.x <= this.size.w && p.y <= this.size.h) { const b = this.addBox('text', p); b.enterEditing(); b.selectAll(); }
      }
    });
    c.on('mouse:down', (e: any) => {
      const ev = e.e as MouseEvent;
      if (this.tool === 'hand' || this.spaceDown || ev.button === 1) { this.panDrag = { x: ev.clientX, y: ev.clientY }; c.setCursor('grabbing'); return; }
      if (this.tool === 'connect') {
        const t = e.target;
        this.linkFrom = { obj: t && !(t instanceof Connector) ? t : (null as any), start: e.scenePoint, now: e.scenePoint };
        return;
      }
      if (!this.adjusting) return;
      if (e.target === this.adjusting) this.drag = { start: e.scenePoint, panX: this.adjusting.pcPanX, panY: this.adjusting.pcPanY };
      else this.endAdjust();
    });
    c.on('mouse:move', (e: any) => {
      const ev = e.e as MouseEvent;
      if (this.panDrag) { c.relativePan(new Point(ev.clientX - this.panDrag.x, ev.clientY - this.panDrag.y)); this.panDrag = { x: ev.clientX, y: ev.clientY }; return; }
      if (this.linkFrom) { this.linkFrom.now = e.scenePoint; c.requestRenderAll(); return; }
      if (!this.adjusting || !this.drag) return;
      const f = this.adjusting, src = getAsset(f.pcAsset);
      if (!src) return;
      const d = e.scenePoint.subtract(this.drag.start);
      const a = util.degreesToRadians(-(f.angle || 0));
      const dx = d.x * Math.cos(a) - d.y * Math.sin(a), dy = d.x * Math.sin(a) + d.y * Math.cos(a);
      const b = f.pictureBox({ w: src.w, h: src.h });
      const sx = b.slackX * (f.scaleX || 1), sy = b.slackY * (f.scaleY || 1);
      f.pcPanX = sx > 0.5 ? clamp(this.drag.panX - dx / sx, -1, 1) : 0;
      f.pcPanY = sy > 0.5 ? clamp(this.drag.panY - dy / sy, -1, 1) : 0;
      c.requestRenderAll();
    });
    c.on('mouse:up', (e: any) => {
      if (this.panDrag) { this.panDrag = null; c.setCursor(this.tool === 'hand' || this.spaceDown ? 'grab' : 'default'); return; }
      if (this.linkFrom) { const l = this.linkFrom; this.linkFrom = null; this.finishLink(l.obj, l.start, e.scenePoint, e.target); return; }
      if (this.drag) { this.drag = null; this.commit(); this.onAdjust(this.adjusting); }
    });
    c.on('mouse:wheel', (e: any) => {
      const ev = e.e as WheelEvent;
      if (this.adjusting && e.target === this.adjusting) {
        this.setPictureZoom(this.adjusting, this.adjusting.pcZoom * Math.exp(-ev.deltaY * 0.0015));
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      if (ev.ctrlKey || ev.metaKey) {
        const z = clamp(c.getZoom() * Math.exp(-ev.deltaY * 0.002), 0.05, 8);
        c.zoomToPoint(new Point(ev.offsetX, ev.offsetY), z);
        this.afterZoom();
      } else {
        const v = c.viewportTransform!.slice() as any;
        v[4] -= ev.shiftKey ? ev.deltaY : ev.deltaX; v[5] -= ev.shiftKey ? 0 : ev.deltaY;
        c.setViewportTransform(v);
      }
      ev.preventDefault(); ev.stopPropagation();
    });
    onFontLoaded(family => this.refreshFont(family));
    new ResizeObserver(() => this.resize()).observe(host);
    this.setupDrop();
    this.resize();
  }

  // ---- view -----------------------------------------------------------------------------
  resize() {
    if (!this.canvas) return;
    const r = this.host.getBoundingClientRect();
    this.canvas.setDimensions({ width: Math.max(50, r.width), height: Math.max(50, r.height) });
    this.zoomFit();
  }
  private fitZoom() { return Math.min((this.canvas.getWidth() - 48) / this.size.w, (this.canvas.getHeight() - 48) / this.size.h); }
  zoomFit() {
    const c = this.canvas, W = this.size.w, H = this.size.h, z = this.fitZoom();
    c.setViewportTransform([z, 0, 0, z, (c.getWidth() - W * z) / 2, (c.getHeight() - H * z) / 2]);
    this.afterZoom();
  }
  zoomBy(f: number) {
    const c = this.canvas;
    c.zoomToPoint(new Point(c.getWidth() / 2, c.getHeight() / 2), clamp(c.getZoom() * f, 0.05, 8));
    this.afterZoom();
  }
  zoomPercent() { return Math.round((this.canvas.getZoom() / this.fitZoom()) * 100); }
  private afterZoom() {
    for (const o of this.objects()) if (o instanceof Box) this.syncPad(o);
    this.canvas.requestRenderAll();
    this.onZoom();
  }
  /** A box's selection outline and click area include the space around its text. */
  syncPad(b: Box) { b.padding = b.pad() * this.canvas.getZoom() * (b.scaleX || 1); b.setCoords(); }
  viewCentre(): Point {
    const c = this.canvas;
    const p = util.transformPoint(new Point(c.getWidth() / 2, c.getHeight() / 2), util.invertTransform(c.viewportTransform!));
    return new Point(clamp(p.x, 0, this.size.w), clamp(p.y, 0, this.size.h));
  }
  setTool(t: 'select' | 'connect' | 'hand') {
    this.tool = t;
    const c = this.canvas;
    const busy = t !== 'select';
    c.selection = !busy;
    if (busy) c.discardActiveObject();
    for (const o of this.objects() as any[]) o.selectable = !busy;
    c.defaultCursor = t === 'hand' ? 'grab' : t === 'connect' ? 'crosshair' : 'default';
    c.hoverCursor = t === 'hand' ? 'grab' : t === 'connect' ? 'crosshair' : 'move';
    c.requestRenderAll();
    this.onTool(t);
  }

  // ---- pages and documents ---------------------------------------------------------------
  get page(): Page { return this.doc.pages[this.current]; }

  private makePageBg() {
    this.pageBg = new PageBg({
      left: 0, top: 0, width: this.size.w, height: this.size.h, originX: 'left', originY: 'top',
      fill: this.page?.bg || '#ffffff', selectable: false, evented: false, excludeFromExport: true, hoverCursor: 'default',
      shadow: new Shadow({ color: 'rgba(0,0,0,0.25)', blur: 22, offsetX: 0, offsetY: 4 }),
    } as any);
    (this.pageBg as any).pcType = 'pagebg';
    this.pageBg.pcGrid = this.doc.grid ? Math.round(40 * this.U) : 0;
  }
  objects(): FabricObject[] { return this.canvas.getObjects().filter((o: any) => o.pcType !== 'pagebg'); }
  serialize(): any { return { objects: this.objects().map(o => o.toObject()) }; }

  /** Start a new plan. `build` adds the template's objects to the first page. */
  async newDoc(title: string, sizeId: string, build?: (ed: Editor) => Promise<void> | void, tpl?: PageTpl) {
    this.size = pageSize(sizeId);
    this.doc = { title, sizeId: this.size.id, pages: [{ id: newId(), json: { objects: [] }, bg: '#ffffff', tpl }], grid: false };
    this.current = 0;
    await ensureFonts([TITLE_FONT, TEXT_FONT, HAND_FONT]);
    await this.loadCurrent();
    this.zoomFit();
    if (build) {
      this.loading = true;
      try { await build(this); } finally { this.loading = false; }
    }
    this.page.json = this.serialize();
    this.undoStack = []; this.redoStack = [];
    this.last = JSON.stringify(this.page.json);
    this.canvas.requestRenderAll();
    this.onPages();
    this.makeThumbs();
  }

  async openDoc(doc: Doc) {
    this.doc = doc;
    this.size = pageSize(doc.sizeId);
    this.current = 0;
    await this.loadCurrent();
    this.undoStack = []; this.redoStack = [];
    this.zoomFit();
    this.onPages();
    this.makeThumbs();
  }

  private async loadCurrent() {
    this.loading = true;
    const c = this.canvas;
    this.endAdjust();
    c.discardActiveObject();
    c.clear();
    this.makePageBg();
    c.add(this.pageBg);
    const json = this.page.json || { objects: [] };
    await ensureFonts(fontsIn(json.objects || []));
    const objs = await util.enlivenObjects<FabricObject>(json.objects || []);
    objs.forEach(o => { this.prepare(o); c.add(o); });
    this.raiseAnnotations();
    if (this.tool !== 'select') this.setTool(this.tool);
    c.requestRenderAll();
    this.last = JSON.stringify(this.serialize());
    this.loading = false;
    this.onSelection([]);
  }

  /** Settings every object gets (also after loading). */
  prepare(o: any) {
    this.applyLock(o);
    if (o instanceof Box) this.syncPad(o);
    if (o instanceof Swatch) o.set({ lockSkewingX: true, lockSkewingY: true });
  }
  isLocked(o: any) { return !!o?.pcLocked; }
  applyLock(o: any) {
    const l = this.isLocked(o);
    if (o instanceof Connector) { const joined = !!(o.pcFrom || o.pcTo); o.set({ lockMovementX: l || joined, lockMovementY: l || joined, hasControls: !l }); return; }
    if (o instanceof Pin) { o.set({ lockMovementX: l, lockMovementY: l }); return; }
    o.set({ lockMovementX: l, lockMovementY: l, lockRotation: l, lockScalingX: l, lockScalingY: l, hasControls: !l });
  }

  flush() { if (this.page) this.page.json = this.serialize(); }

  async goToPage(i: number) {
    if (i === this.current || i < 0 || i >= this.doc.pages.length) return;
    this.flush();
    this.current = i;
    this.undoStack = []; this.redoStack = [];
    await this.loadCurrent();
    this.onPages();
  }
  /** Add a page after this one: blank, a copy, or built by a template. */
  async addPage(how: 'blank' | 'copy' | 'template', build?: (ed: Editor) => Promise<void> | void, tpl?: PageTpl) {
    this.flush();
    const p = this.page;
    const np: Page = how === 'copy' ? { ...JSON.parse(JSON.stringify(p)), id: newId(), thumb: p.thumb } : { id: newId(), json: { objects: [] }, bg: p.bg, tpl };
    if (how === 'copy') this.reId(np.json.objects);
    this.doc.pages.splice(this.current + 1, 0, np);
    this.current += 1;
    this.undoStack = []; this.redoStack = [];
    await this.loadCurrent();
    if (build) { this.loading = true; try { await build(this); } finally { this.loading = false; } }
    this.flush();
    this.last = JSON.stringify(this.page.json);
    this.onPages();
    this.changed();
  }
  async deletePage() {
    if (this.doc.pages.length < 2) { this.onMessage('A plan needs at least one page.'); return; }
    this.doc.pages.splice(this.current, 1);
    this.current = Math.min(this.current, this.doc.pages.length - 1);
    this.undoStack = []; this.redoStack = [];
    await this.loadCurrent();
    this.onPages();
    this.onChange();
  }
  movePage(dir: -1 | 1) {
    const i = this.current, j = i + dir;
    if (j < 0 || j >= this.doc.pages.length) return;
    this.flush();
    const p = this.doc.pages;
    [p[i], p[j]] = [p[j], p[i]];
    this.current = j;
    this.onPages();
    this.onChange();
  }
  setBackground(colour: string) {
    this.page.bg = colour;
    this.pageBg.set({ fill: colour });
    this.canvas.requestRenderAll();
    this.flush();
    this.changed();
  }
  setGrid(on: boolean) {
    this.doc.grid = on;
    this.pageBg.pcGrid = on ? Math.round(40 * this.U) : 0;
    this.canvas.requestRenderAll();
    this.onChange();
  }

  // ---- history ---------------------------------------------------------------------------
  commit() {
    if (this.loading || !this.page) return;
    const now = JSON.stringify(this.serialize());
    if (now === this.last) return;
    this.undoStack.push(this.last);
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
    this.last = now;
    this.page.json = JSON.parse(now);
    this.changed();
  }
  private thumbTimer = 0;
  private changed() {
    this.onChange();
    clearTimeout(this.thumbTimer);
    this.thumbTimer = window.setTimeout(() => this.makeThumb(this.current), 700);
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  async undo() { await this.step(this.undoStack, this.redoStack); }
  async redo() { await this.step(this.redoStack, this.undoStack); }
  private async step(from: string[], to: string[]) {
    if (!from.length) return;
    to.push(this.last);
    const s = from.pop()!;
    this.page.json = JSON.parse(s);
    const keepU = this.undoStack, keepR = this.redoStack;
    await this.loadCurrent();
    this.undoStack = keepU; this.redoStack = keepR;
    this.last = s;
    this.changed();
  }

  // ---- finding things --------------------------------------------------------------------
  byId(id: string | null | undefined): FabricObject | undefined { return id ? this.objects().find((o: any) => o.pcId === id) : undefined; }
  connectors(): Connector[] { return this.objects().filter(o => o instanceof Connector) as Connector[]; }
  private moving(t: any): Set<FabricObject> {
    if (!t) return new Set();
    return new Set(t instanceof ActiveSelection ? t.getObjects() : [t]);
  }

  // ---- joined lines ----------------------------------------------------------------------
  private anchor(o: FabricObject, toward: Point): Point {
    if (o instanceof Pin) return o.getCenterPoint();
    const r = o instanceof Box ? o.outline() : o.getBoundingRect();
    return edgePoint(r, toward, 4 * this.U);
  }
  /** Move the ends of joined lines to the edges of what they join. */
  updateConnectors(only?: Set<FabricObject>) {
    const map = new Map<string, FabricObject>();
    for (const o of this.objects() as any[]) if (o.pcId) map.set(o.pcId, o);
    for (const c of this.connectors()) {
      if (c.group || (!c.pcFrom && !c.pcTo)) continue;
      const A = map.get(c.pcFrom), B = map.get(c.pcTo);
      if (only && !((A && only.has(A)) || (B && only.has(B)))) continue;
      const [a0, b0] = c.ends();
      const ca = A ? A.getCenterPoint() : a0, cb = B ? B.getCenterPoint() : b0;
      c.setEnds(A ? this.anchor(A, cb) : a0, B ? this.anchor(B, ca) : b0);
    }
    this.canvas.requestRenderAll();
  }
  /** Something you can join a line to, under a page point (not lines, not the thing itself). */
  private targetAt(p: Point, not?: FabricObject): FabricObject | undefined {
    const objs = this.objects();
    for (let i = objs.length - 1; i >= 0; i--) {
      const o: any = objs[i];
      if (o === not || o instanceof Connector || !o.visible) continue;
      const r = o instanceof Box ? o.outline() : o.getBoundingRect();
      if (p.x >= r.left && p.x <= r.left + r.width && p.y >= r.top && p.y <= r.top + r.height) return o;
    }
    return undefined;
  }
  /** After dragging a line's end: join it to whatever it was dropped on. */
  private attachEnd(c: Connector, which: 'A' | 'B') {
    const [a, b] = c.ends();
    const p = which === 'A' ? a : b;
    const other = this.byId(which === 'A' ? c.pcTo : c.pcFrom);
    const t = this.targetAt(p);
    if (t && t !== other && (t as any).pcId) {
      if (which === 'A') c.pcFrom = (t as any).pcId; else c.pcTo = (t as any).pcId;
    }
    this.applyLock(c);
    this.updateConnectors(new Set(t ? [t] : []));
    this.canvas.requestRenderAll();
  }
  makeConnector(opts: { from?: FabricObject; to?: FabricObject; a?: Point; b?: Point; curve?: Curve; headA?: Head; headB?: Head; stroke?: string; width?: number; dash?: boolean; owner?: string }) {
    const c = new Connector({
      stroke: opts.stroke || '#334155', strokeWidth: opts.width ?? 4 * this.U, strokeDashArray: opts.dash ? [3 * (opts.width ?? 4 * this.U), 2.5 * (opts.width ?? 4 * this.U)] : null,
      pcCurve: opts.curve || 'straight', pcHeadA: opts.headA || 'none', pcHeadB: opts.headB || 'arrow',
      pcFrom: (opts.from as any)?.pcId || '', pcTo: (opts.to as any)?.pcId || '', pcOwner: opts.owner || '',
    } as any);
    const ca = opts.from ? opts.from.getCenterPoint() : opts.a!, cb = opts.to ? opts.to.getCenterPoint() : opts.b!;
    c.setEnds(opts.from ? this.anchor(opts.from, cb) : ca, opts.to ? this.anchor(opts.to, ca) : cb);
    this.prepare(c);
    // Lines go just under the things they join.
    const objs = this.canvas.getObjects();
    const idx = [opts.from, opts.to].filter(Boolean).map(o => objs.indexOf(o!)).filter(i => i >= 0);
    if (idx.length) this.canvas.insertAt(Math.max(1, Math.min(...idx)), c); else this.canvas.add(c);
    return c;
  }
  private finishLink(from: FabricObject | null, start: Point, end: Point, target: any) {
    this.canvas.requestRenderAll();
    const to = target && !(target instanceof Connector) && target !== from ? target : this.targetAt(end, from || undefined);
    if (!from && !to && Math.hypot(end.x - start.x, end.y - start.y) < 10) { this.onMessage('Drag from one thing to another to join them with an arrow.'); return; }
    if (from && from === to) return;
    if (Math.hypot(end.x - start.x, end.y - start.y) < 6 && !to) return;
    const c = this.makeConnector({ from: from || undefined, to: to || undefined, a: start, b: end, headB: 'arrow' });
    (c as any).selectable = false;
    this.commit();
  }

  // ---- adding things ---------------------------------------------------------------------
  /** Put a new object in the middle of the view (or at `at`) and select it. */
  place(o: FabricObject, at?: Point, select = true) {
    const p = at || this.viewCentre();
    o.setPositionByOrigin(p, 'center', 'center');
    this.prepare(o);
    this.canvas.add(o);
    this.raiseAnnotations();
    o.setCoords();
    if (this.tool !== 'select') (o as any).selectable = false;
    if (select && !this.loading && this.tool === 'select') this.select(o);
    this.canvas.requestRenderAll();
    if (!this.loading) this.commit();
    return o;
  }
  boxStyle(kind: BoxKind): any {
    const U = this.U;
    switch (kind) {
      case 'title': return { fontFamily: TITLE_FONT, fontSize: 54 * U, fontWeight: 700, fill: '#0f172a', textAlign: 'left', pcAuto: true, pcMaxW: this.size.w * 0.85 };
      case 'heading': return { fontFamily: TITLE_FONT, fontSize: 32 * U, fontWeight: 600, fill: '#0f172a', textAlign: 'left', pcAuto: true, pcMaxW: this.size.w * 0.7 };
      case 'text': return { fontFamily: TEXT_FONT, fontSize: 22 * U, fill: '#1e293b', textAlign: 'left', width: 420 * U, lineHeight: 1.25 };
      case 'note': return { fontFamily: HAND_FONT, fontSize: 24 * U, fill: '#1e293b', textAlign: 'left', width: 250 * U, pcShape: 'note', pcFill: NOTE_COLOURS[0], pcShadow: true, pcPadF: 0.7, lineHeight: 1.15 };
      case 'label': return { fontFamily: TEXT_FONT, fontSize: 20 * U, fill: '#0f172a', textAlign: 'left', pcShape: 'round', pcFill: '#ffffff', pcStroke: ANNOT, pcStrokeW: 2.5 * U, pcPadF: 0.5, pcAuto: true, pcMaxW: 330 * U, lineHeight: 1.2 };
      case 'hand': return { fontFamily: HAND_FONT, fontSize: 30 * U, fill: '#1e3a8a', textAlign: 'left', pcAuto: true, pcMaxW: 520 * U };
      case 'marker': return { fontFamily: TEXT_FONT, fontSize: 24 * U, fontWeight: 700, fill: '#ffffff', textAlign: 'center', pcShape: 'ellipse', pcFill: ANNOT, pcPadF: 0.55, pcAuto: true, pcMaxW: 100 * U };
      case 'flow': return { fontFamily: TEXT_FONT, fontSize: 22 * U, fill: '#0f172a', textAlign: 'center', pcShape: 'round', pcFill: '#e0f2fe', pcStroke: '#0369a1', pcStrokeW: 2.5 * U, pcPadF: 0.8, pcAuto: true, pcMaxW: 300 * U };
    }
  }
  makeBox(kind: BoxKind, text: string, extra: any = {}): Box {
    const b = new Box(text, { ...this.boxStyle(kind), ...extra });
    b.fit();
    return b;
  }
  addBox(kind: BoxKind, at?: Point, text?: string, extra: any = {}): Box {
    const def: Record<BoxKind, string> = { title: 'Title', heading: 'Heading', text: 'Type your text here', note: 'Write a note', label: 'Label', hand: 'A handwritten note', marker: String(this.nextMarker()), flow: 'Step' };
    const b = this.makeBox(kind, text ?? def[kind], extra);
    if (kind === 'note') b.pcFill = NOTE_COLOURS[this.objects().filter((o: any) => o.pcShape === 'note').length % NOTE_COLOURS.length];
    this.place(b, at);
    return b;
  }
  nextMarker() {
    let n = 0;
    for (const o of this.objects() as any[]) if (o instanceof Box && o.pcRole === 'marker') n = Math.max(n, parseInt(o.text, 10) || 0);
    return n + 1;
  }
  addMarker(at?: Point) {
    const b = this.makeBox('marker', String(this.nextMarker()), { pcRole: 'marker' });
    return this.place(b, at) as Box;
  }
  addShape(kind: ShapeKind, at?: Point) {
    const U = this.U, s = 220 * U, sw = 5 * U;
    const style = { fill: 'transparent', stroke: ANNOT, strokeWidth: sw, strokeUniform: true, strokeLineJoin: 'round' } as any;
    let o: FabricObject;
    if (kind === 'rect') o = new Rect({ width: s * 1.3, height: s * 0.85, ...style });
    else if (kind === 'round') o = new Rect({ width: s * 1.3, height: s * 0.85, rx: s * 0.14, ry: s * 0.14, ...style });
    else if (kind === 'circle') o = new Ellipse({ rx: s * 0.6, ry: s * 0.45, ...style });
    else if (kind === 'triangle') o = new Triangle({ width: s, height: s * 0.85, ...style });
    else o = new Polygon([{ x: 0, y: -s / 2 }, { x: s * 0.6, y: 0 }, { x: 0, y: s / 2 }, { x: -s * 0.6, y: 0 }], { ...style });
    (o as any).pcType = 'shape'; (o as any).pcId = newId();
    return this.place(o, at);
  }
  addLine(kind: 'line' | 'arrow' | 'arrow2', at?: Point) {
    const p = at || this.viewCentre(), L = 150 * this.U;
    const c = this.makeConnector({ a: new Point(p.x - L, p.y), b: new Point(p.x + L, p.y), headA: kind === 'arrow2' ? 'arrow' : 'none', headB: kind === 'line' ? 'none' : 'arrow', stroke: '#0f172a', width: 5 * this.U });
    this.canvas.remove(c); this.canvas.add(c);
    if (this.tool === 'select') this.select(c);
    this.commit();
    return c;
  }
  addSwatch(colour = '#2a9d8f', at?: Point, name = '') {
    const w = 130 * this.U;
    const s = new Swatch({ width: w, height: w * 1.42, fill: colour, pcName: name });
    return this.place(s, at) as Swatch;
  }
  addFrame(at?: Point, w = 480 * this.U, h = 300 * this.U, extra: any = {}) {
    const f = new PicFrame({ width: w, height: h, ...extra });
    return this.place(f, at) as PicFrame;
  }

  /** An annotation: a label joined by a line to a pin you drag onto the thing you mean. */
  addAnnotation(pinAt?: Point, text = '', labelAt?: Point, colour = ANNOT): Box {
    const U = this.U;
    const pin = pinAt || this.viewCentre();
    const lp = labelAt || new Point(clamp(pin.x + 230 * U, 160 * U, this.size.w - 160 * U), clamp(pin.y - 140 * U, 60 * U, this.size.h - 60 * U));
    const label = this.makeBox('label', text, { pcStroke: colour, pcRole: 'annotation', pcHint: 'Type a label' });
    label.setPositionByOrigin(lp, 'center', 'center');
    this.prepare(label);
    const dot = new Pin({ fill: colour, radius: 9 * U, strokeWidth: 3 * U, pcOwner: label.pcId } as any);
    dot.setPositionByOrigin(pin, 'center', 'center');
    this.prepare(dot);
    this.canvas.add(label, dot);
    this.makeConnector({ from: label, to: dot, headB: 'none', stroke: colour, width: 3 * U, owner: label.pcId });
    this.raiseAnnotations();
    if (!this.loading && this.tool === 'select') this.select(label);
    this.canvas.requestRenderAll();
    if (!this.loading) this.commit();
    return label;
  }
  /** Change an annotation's colour (label outline, line and pin together). */
  setAnnotationColour(label: Box, colour: string) {
    label.set({ pcStroke: colour });
    for (const o of this.objects() as any[]) if (o.pcOwner === label.pcId) { if (o instanceof Pin) o.set({ fill: colour }); else o.set({ stroke: colour }); }
    this.canvas.requestRenderAll();
    this.commit();
  }

  // ---- mind maps -------------------------------------------------------------------------
  isNode(o: any): o is Box & { pcNodeMark: true } { return o instanceof Box && o.pcRole === 'node'; }
  parentOf(n: Box) { const p = this.byId(n.pcParent); return this.isNode(p) ? p : undefined; }
  childrenOf(n: Box) { return this.objects().filter(o => this.isNode(o) && o.pcParent === n.pcId) as Box[]; }
  depthOf(n: Box) { let d = 0, p = this.parentOf(n); while (p && d < 50) { d++; p = this.parentOf(p); } return d; }
  rootOf(n: Box) { let r = n, p = this.parentOf(n), d = 0; while (p && d < 50) { r = p; p = this.parentOf(p); d++; } return r; }
  nodeStyle(depth: number, colour: string): any {
    const U = this.U;
    if (depth === 0) return { fontFamily: TITLE_FONT, fontSize: 38 * U, fontWeight: 700, fill: '#ffffff', textAlign: 'center', pcShape: 'pill', pcFill: '#1e293b', pcPadF: 0.6, pcAuto: true, pcMaxW: 380 * U, pcShadow: true };
    if (depth === 1) return { fontFamily: TEXT_FONT, fontSize: 27 * U, fontWeight: 600, fill: '#ffffff', textAlign: 'center', pcShape: 'pill', pcFill: colour, pcPadF: 0.55, pcAuto: true, pcMaxW: 300 * U };
    return { fontFamily: TEXT_FONT, fontSize: 21 * U, fill: '#0f172a', textAlign: 'center', pcShape: 'round', pcFill: '#ffffff', pcStroke: colour, pcStrokeW: 2.5 * U, pcPadF: 0.5, pcAuto: true, pcMaxW: 260 * U };
  }
  /** Add a mind-map node: the centre (no parent) or a branch of `parent`. */
  addNode(parent: Box | null, text?: string, at?: Point, select = true): Box {
    const U = this.U;
    const depth = parent ? this.depthOf(parent) + 1 : 0;
    let colour = '#1e293b';
    if (parent) colour = depth === 1 ? BRANCH_COLOURS[this.childrenOf(parent).length % BRANCH_COLOURS.length] : parent.pcBranch || '#334155';
    const n = new Box(text ?? (depth === 0 ? 'Main idea' : 'New idea'), { ...this.nodeStyle(depth, colour), pcRole: 'node', pcParent: parent?.pcId || '', pcBranch: colour });
    n.fit();
    let p = at;
    if (!p && parent) {
      const pc = parent.getCenterPoint(), k = this.childrenOf(parent).length;
      const gp = this.parentOf(parent);
      if (!gp) {
        const angles = [-30, 210, 30, 150, -90, 90, -60, 240, 60, 120];
        const a = util.degreesToRadians(angles[k % angles.length]);
        p = new Point(pc.x + Math.cos(a) * 380 * U, pc.y + Math.sin(a) * 270 * U);
      } else {
        const d = pc.subtract(gp.getCenterPoint());
        const base = Math.atan2(d.y, d.x), spread = [0, 0.5, -0.5, 1, -1, 1.4, -1.4][k % 7];
        p = new Point(pc.x + Math.cos(base + spread) * 270 * U, pc.y + Math.sin(base + spread) * 200 * U);
      }
      p = new Point(clamp(p.x, 80 * U, this.size.w - 80 * U), clamp(p.y, 50 * U, this.size.h - 50 * U));
    }
    n.setPositionByOrigin(p || this.viewCentre(), 'center', 'center');
    this.prepare(n);
    this.canvas.add(n);
    if (parent) this.makeConnector({ from: parent, to: n, curve: 'curved', headB: 'none', stroke: colour, width: (depth === 1 ? 7 : 4) * U });
    if (select && !this.loading && this.tool === 'select') this.select(n);
    this.canvas.requestRenderAll();
    if (!this.loading) this.commit();
    return n;
  }
  addSibling(n: Box): Box { const p = this.parentOf(n); return p ? this.addNode(p) : this.addNode(n); }
  /** Spread a mind map evenly around its centre. */
  tidy(any: Box) {
    const root = this.rootOf(any), U = this.U;
    const leaves = (n: Box, seen = new Set<Box>()): number => { if (seen.has(n)) return 1; seen.add(n); const k = this.childrenOf(n); return k.length ? k.reduce((s, c) => s + leaves(c, seen), 0) : 1; };
    const c0 = root.getCenterPoint();
    const pos = new Map<Box, { a: number; r: number }>();
    const lay = (n: Box, a0: number, a1: number, depth: number, seen: Set<Box>) => {
      const kids = this.childrenOf(n).filter(k => !seen.has(k));
      kids.sort((p, q) => this.angleFrom(c0, p) - this.angleFrom(c0, q));
      const total = kids.reduce((s, k) => s + leaves(k), 0) || 1;
      let a = a0;
      for (const k of kids) {
        seen.add(k);
        const span = ((a1 - a0) * leaves(k)) / total;
        pos.set(k, { a: a + span / 2, r: 330 + (depth) * 260 });
        lay(k, a, a + span, depth + 1, seen);
        a += span;
      }
    };
    lay(root, -Math.PI / 2, Math.PI * 1.5, 0, new Set([root]));
    if (!pos.size) return;
    // Wider than tall on landscape pages; shrink to fit the page.
    const ar = clamp(this.size.w / this.size.h, 0.8, 1.7);
    let maxX = 1, maxY = 1;
    for (const { a, r } of pos.values()) { maxX = Math.max(maxX, Math.abs(Math.cos(a) * r * ar) + 140); maxY = Math.max(maxY, Math.abs(Math.sin(a) * r) + 60); }
    const s = Math.min(1.25, (this.size.w / 2 - 40 * U) / (maxX * U), (this.size.h / 2 - 30 * U) / (maxY * U));
    const centre = new Point(this.size.w / 2, this.size.h / 2);
    root.setPositionByOrigin(centre, 'center', 'center'); root.setCoords();
    for (const [n, { a, r }] of pos) {
      n.setPositionByOrigin(new Point(centre.x + Math.cos(a) * r * ar * s * U, centre.y + Math.sin(a) * r * s * U), 'center', 'center');
      n.setCoords();
    }
    void c0;
    this.updateConnectors();
    this.canvas.requestRenderAll();
    if (!this.loading) this.commit();
  }
  private angleFrom(c: Point, o: FabricObject) { const p = o.getCenterPoint(); let a = Math.atan2(p.y - c.y, p.x - c.x); if (a < -Math.PI / 2) a += Math.PI * 2; return a; }

  // ---- pictures --------------------------------------------------------------------------
  frameAt(p: Point): PicFrame | undefined {
    const objs = this.objects();
    for (let i = objs.length - 1; i >= 0; i--) { const o = objs[i]; if (o instanceof PicFrame && o.containsPoint(p)) return o; }
    return undefined;
  }
  /** Put a picture in a frame. Empty "sketch" frames change shape to match the picture. */
  fillFrame(f: PicFrame, a: Asset) {
    if (f.pcRole === 'sketch' && !f.pcAsset) {
      const maxW = f.width * (f.scaleX || 1), maxH = f.height * (f.scaleY || 1);
      const s = Math.min(maxW / a.w, maxH / a.h);
      const c = f.getCenterPoint();
      f.set({ width: a.w * s, height: a.h * s, scaleX: 1, scaleY: 1 });
      f.setPositionByOrigin(c, 'center', 'center');
    }
    f.set({ pcAsset: a.id, pcZoom: 1, pcPanX: 0, pcPanY: 0 });
    f.setCoords();
    this.updateConnectors(new Set([f]));
    this.canvas.requestRenderAll();
    this.commit();
    this.onSelection(this.canvas.getActiveObjects());
  }
  addPicture(a: Asset, at?: Point, maxF = 0.5) {
    const s = Math.min((this.size.w * maxF) / a.w, (this.size.h * maxF) / a.h, 1.5);
    const f = new PicFrame({ width: a.w * s, height: a.h * s, pcAsset: a.id });
    return this.place(f, at) as PicFrame;
  }
  async placePictures(files: File[], at?: Point) {
    let off = 0;
    for (const file of files) {
      try {
        const a = await importPicture(file, file.name);
        const sel = this.canvas.getActiveObject();
        // Dropped on a frame, or an empty frame is selected, or the page has an empty sketch frame
        // (visualisation diagram, concept design): the picture goes into it.
        const emptySketch = this.objects().find(o => o instanceof PicFrame && o.pcRole === 'sketch' && !o.pcAsset) as PicFrame | undefined;
        const target = at ? this.frameAt(at) : sel instanceof PicFrame && !sel.pcAsset ? sel : emptySketch;
        if (target && !target.pcAsset) { this.select(target); this.fillFrame(target, a); }
        else this.addPicture(a, at ? new Point(at.x + off, at.y + off) : undefined);
        off += 30 * this.U;
      } catch (e: any) { this.onMessage(e?.message || String(e), 'error'); }
    }
  }
  removePicture(f: PicFrame) { this.endAdjust(); f.set({ pcAsset: null }); this.canvas.requestRenderAll(); this.commit(); this.onSelection([f]); }
  startAdjust(f: PicFrame) {
    if (!f.pcAsset) return;
    this.endAdjust();
    this.adjusting = f;
    f.pcAdjust = true;
    f.set({ lockMovementX: true, lockMovementY: true, hasControls: false });
    this.canvas.requestRenderAll();
    this.onAdjust(f);
  }
  endAdjust() {
    const f = this.adjusting;
    if (!f) return;
    this.adjusting = null;
    f.pcAdjust = false;
    this.applyLock(f);
    this.canvas.requestRenderAll();
    this.onAdjust(null);
  }
  setPictureZoom(f: PicFrame, z: number) {
    f.pcZoom = clamp(z, 1, 6);
    this.canvas.requestRenderAll();
    clearTimeout((this as any)._zt);
    (this as any)._zt = setTimeout(() => this.commit(), 300);
  }

  // ---- selection tools -------------------------------------------------------------------
  select(o: FabricObject) { this.canvas.setActiveObject(o); this.canvas.requestRenderAll(); this.onSelection(this.canvas.getActiveObjects()); }
  selectAll() {
    const objs = this.objects().filter(o => !this.isLocked(o) && (o as any).selectable !== false);
    this.canvas.discardActiveObject();
    if (objs.length === 1) this.canvas.setActiveObject(objs[0]);
    else if (objs.length) this.canvas.setActiveObject(new ActiveSelection(objs, { canvas: this.canvas }));
    this.canvas.requestRenderAll();
    this.onSelection(this.canvas.getActiveObjects());
  }

  /** Everything that goes with these objects: an annotation's pin and line, a node's branches, lines joined to them. */
  private withRelated(objs: FabricObject[], forDelete: boolean): FabricObject[] {
    const out = new Set<FabricObject>(objs);
    const all = this.objects() as any[];
    let grew = true;
    while (grew) {
      grew = false;
      const ids = new Set([...out].map((o: any) => o.pcId).filter(Boolean));
      for (const o of all) {
        if (out.has(o)) continue;
        const owned = o.pcOwner && ids.has(o.pcOwner);
        const branch = forDelete && this.isNode(o) && ids.has(o.pcParent);
        const joined = o instanceof Connector && (forDelete ? ids.has(o.pcFrom) || ids.has(o.pcTo) : ids.has(o.pcFrom) && ids.has(o.pcTo));
        const pinOfLine = forDelete && o instanceof Pin && [...out].some((x: any) => x instanceof Connector && x.pcOwner && x.pcOwner === o.pcOwner);
        if (owned || branch || joined || pinOfLine) { out.add(o); grew = true; }
      }
    }
    return [...out];
  }

  deleteSelected() {
    let objs = this.canvas.getActiveObjects();
    if (!objs.length) return;
    if (objs.some(o => this.isLocked(o))) {
      objs = objs.filter(o => !this.isLocked(o));
      this.onMessage('Locked things are not deleted. Unlock them first.', 'info');
      if (!objs.length) return;
    }
    this.endAdjust();
    this.canvas.discardActiveObject();
    const kill = this.withRelated(objs, true);
    for (const o of kill) this.canvas.remove(o);
    // Lines that were joined to something now deleted keep their place but come loose.
    const gone = new Set(kill.map((o: any) => o.pcId));
    for (const c of this.connectors()) { if (gone.has(c.pcFrom)) c.pcFrom = ''; if (gone.has(c.pcTo)) c.pcTo = ''; this.applyLock(c); }
    this.canvas.requestRenderAll();
    this.commit();
  }

  /** Copies of objects (with their pins and lines), with new ids and links kept between the copies. */
  private async cloneJson(jsons: any[], off: number): Promise<FabricObject[]> {
    const map = new Map<string, string>();
    for (const j of jsons) if (j.pcId) map.set(j.pcId, newId());
    const fix = jsons.map(j => {
      const o = JSON.parse(JSON.stringify(j));
      if (o.pcId) o.pcId = map.get(o.pcId);
      for (const k of ['pcFrom', 'pcTo', 'pcOwner', 'pcParent']) if (o[k]) o[k] = map.get(o[k]) || (k === 'pcOwner' ? o[k] : '');
      o.left = (o.left || 0) + off; o.top = (o.top || 0) + off;
      return o;
    });
    const objs = await util.enlivenObjects<FabricObject>(fix);
    objs.forEach(o => { this.prepare(o); this.canvas.add(o); });
    this.raiseAnnotations();
    return objs;
  }
  private takeJson(objs: FabricObject[]) {
    // Positions must be page positions, so leave any group selection first.
    const active = this.canvas.getActiveObject();
    if (active instanceof ActiveSelection) this.canvas.discardActiveObject();
    const out = this.withRelated(objs, false).map(o => o.toObject());
    if (active instanceof ActiveSelection) { this.canvas.setActiveObject(new ActiveSelection(objs, { canvas: this.canvas })); }
    return out;
  }
  private selectMany(objs: FabricObject[]) {
    this.canvas.discardActiveObject();
    const main = objs.filter(o => !(o instanceof Pin) && !(o instanceof Connector && (o as any).pcOwner));
    const pick = main.length ? main : objs;
    if (pick.length === 1) this.canvas.setActiveObject(pick[0]);
    else if (pick.length) this.canvas.setActiveObject(new ActiveSelection(pick, { canvas: this.canvas }));
    this.canvas.requestRenderAll();
    this.onSelection(this.canvas.getActiveObjects());
  }
  async duplicate() {
    const objs = this.canvas.getActiveObjects();
    if (!objs.length) return;
    const copies = await this.cloneJson(this.takeJson(objs), 30 * this.U);
    this.selectMany(copies);
    this.commit();
  }
  copy() { const objs = this.canvas.getActiveObjects(); if (objs.length) this.clip = this.takeJson(objs); return objs.length > 0; }
  async paste() {
    if (!this.clip?.length) return false;
    const copies = await this.cloneJson(this.clip, 30 * this.U);
    this.selectMany(copies);
    this.commit();
    return true;
  }
  private reId(objects: any[]) {
    const map = new Map<string, string>();
    for (const o of objects) if (o.pcId) map.set(o.pcId, newId());
    for (const o of objects) {
      if (o.pcId) o.pcId = map.get(o.pcId);
      for (const k of ['pcFrom', 'pcTo', 'pcOwner', 'pcParent']) if (o[k] && map.has(o[k])) o[k] = map.get(o[k]);
    }
  }

  /** Annotations (line, label, dot) and number markers always sit above pictures, shapes and text,
   *  so a picture added later never hides them. Their order among themselves is kept. */
  raiseAnnotations() {
    const c = this.canvas;
    const objs = this.objects() as any[];
    const isTop = (o: any) => o instanceof Box && (o.pcRole === 'annotation' || o.pcRole === 'marker');
    for (const l of objs.filter(isTop)) {
      for (const o of objs) if (o instanceof Connector && o.pcOwner && o.pcOwner === l.pcId) c.bringObjectToFront(o);
      c.bringObjectToFront(l);
    }
    for (const o of objs) if (o instanceof Pin) c.bringObjectToFront(o);
  }

  arrange(how: 'front' | 'forward' | 'backward' | 'back') {
    let objs = this.canvas.getActiveObjects();
    if (!objs.length) return;
    const c = this.canvas;
    // An annotation's line and dot move with its label.
    const ids = new Set(objs.map((o: any) => o.pcId).filter(Boolean));
    const parts = this.objects().filter((o: any) => o.pcOwner && ids.has(o.pcOwner) && !objs.includes(o));
    objs = how === 'back' || how === 'backward' ? [...objs, ...parts] : [...parts, ...objs];
    objs.sort((a, b) => c.getObjects().indexOf(a) - c.getObjects().indexOf(b));
    if (how === 'back' || how === 'backward') objs.reverse();
    for (const o of objs) {
      const i = c.getObjects().indexOf(o);
      if (how === 'front') c.bringObjectToFront(o);
      else if (how === 'forward') c.bringObjectForward(o, true);
      else if (how === 'backward') { if (i > 1) c.sendObjectBackwards(o, true); }
      else { c.sendObjectToBack(o); c.sendObjectToBack(this.pageBg); }
    }
    this.raiseAnnotations();
    c.requestRenderAll();
    this.commit();
  }
  toggleLock() {
    const objs = this.canvas.getActiveObjects();
    const lock = !objs.every((o: any) => o.pcLocked);
    for (const o of objs as any[]) { o.pcLocked = lock; this.applyLock(o); }
    this.canvas.requestRenderAll();
    this.commit();
    this.onSelection(objs);
  }
  nudge(dx: number, dy: number) {
    const o = this.canvas.getActiveObject() as any;
    if (!o || this.isLocked(o) || o.lockMovementX || (o instanceof ActiveSelection && o.getObjects().some((x: any) => this.isLocked(x)))) return;
    o.set({ left: o.left + dx, top: o.top + dy });
    o.setCoords();
    this.updateConnectors(this.moving(o));
    clearTimeout((this as any)._nt);
    (this as any)._nt = setTimeout(() => this.commit(), 300);
  }
  /** Line things up (several selected: with each other; one: with the page). */
  align(how: 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom' | 'spreadH' | 'spreadV') {
    let objs = this.canvas.getActiveObjects().filter(o => !this.isLocked(o) && !(o instanceof Connector && ((o as any).pcFrom || (o as any).pcTo)));
    if (!objs.length) return;
    const active = this.canvas.getActiveObject();
    this.canvas.discardActiveObject();
    const rects = objs.map(o => ({ o, r: o instanceof Box ? o.outline() : o.getBoundingRect() }));
    const one = objs.length === 1;
    const L = one ? 0 : Math.min(...rects.map(x => x.r.left)), T = one ? 0 : Math.min(...rects.map(x => x.r.top));
    const R = one ? this.size.w : Math.max(...rects.map(x => x.r.left + x.r.width)), B = one ? this.size.h : Math.max(...rects.map(x => x.r.top + x.r.height));
    const move = (o: FabricObject, dx: number, dy: number) => { o.set({ left: (o.left || 0) + dx, top: (o.top || 0) + dy }); o.setCoords(); };
    if (how === 'spreadH' || how === 'spreadV') {
      if (objs.length < 3) { this.onMessage('Select three or more things to space them out evenly.'); }
      else {
        const hz = how === 'spreadH';
        rects.sort((a, b) => (hz ? a.r.left - b.r.left : a.r.top - b.r.top));
        const sum = rects.reduce((s, x) => s + (hz ? x.r.width : x.r.height), 0);
        const gap = ((hz ? R - L : B - T) - sum) / (rects.length - 1);
        let pos = hz ? L : T;
        for (const x of rects) { if (hz) move(x.o, pos - x.r.left, 0); else move(x.o, 0, pos - x.r.top); pos += (hz ? x.r.width : x.r.height) + gap; }
      }
    } else {
      for (const { o, r } of rects) {
        if (how === 'left') move(o, L - r.left, 0);
        if (how === 'centre') move(o, (L + R) / 2 - (r.left + r.width / 2), 0);
        if (how === 'right') move(o, R - (r.left + r.width), 0);
        if (how === 'top') move(o, 0, T - r.top);
        if (how === 'middle') move(o, 0, (T + B) / 2 - (r.top + r.height / 2));
        if (how === 'bottom') move(o, 0, B - (r.top + r.height));
      }
    }
    this.updateConnectors();
    objs = objs.filter(o => this.canvas.getObjects().includes(o));
    if (active instanceof ActiveSelection) this.canvas.setActiveObject(new ActiveSelection(objs, { canvas: this.canvas }));
    else if (objs[0]) this.canvas.setActiveObject(objs[0]);
    this.canvas.requestRenderAll();
    this.commit();
  }
  setProp(o: any, props: any, commit = true) {
    o.set(props);
    if (o instanceof Box) {
      if ('fontFamily' in props || 'fontSize' in props || 'fontWeight' in props || 'fontStyle' in props || 'text' in props || 'pcPadF' in props || 'pcAuto' in props) { o.initDimensions(); o.fit(); }
      this.syncPad(o);
    }
    if (o instanceof Connector) { const [a, b] = o.ends(); o.setEnds(a, b); }
    o.setCoords?.();
    o.dirty = true;
    this.updateConnectors(new Set([o]));
    this.canvas.requestRenderAll();
    if (commit) this.commit();
  }
  async setFont(o: any, family: string) { await ensureFont(family); this.setProp(o, { fontFamily: family }); }
  private refreshFont(family: string) {
    if (!this.canvas) return;
    for (const o of this.objects() as any[]) if (o.fontFamily === family && o.initDimensions) { o.initDimensions(); if (o instanceof Box) { o.fit(); this.syncPad(o); } o.setCoords(); o.dirty = true; }
    this.updateConnectors();
    this.canvas.requestRenderAll();
  }
  /** After resizing with the corner handles, turn the stretch into a real size (so lines and text stay sharp). */
  private normalise(t: any) {
    if (!t || t instanceof ActiveSelection) return;
    const sx = t.scaleX || 1, sy = t.scaleY || 1;
    if (sx === 1 && sy === 1) return;
    if (t instanceof Box) { t.set({ fontSize: t.fontSize * sy, width: t.width * sx, scaleX: 1, scaleY: 1 }); t.initDimensions(); if (t.pcAuto) t.set({ pcMaxW: (t.pcMaxW || t.width) * sx }); t.fit(); this.syncPad(t); }
    else if (t instanceof PicFrame || t instanceof Swatch || (t instanceof Rect && t.constructor === Rect)) {
      const rx = (t as any).rx; t.set({ width: t.width * sx, height: t.height * sy, scaleX: 1, scaleY: 1 });
      if (rx) t.set({ rx: rx * Math.min(sx, sy), ry: rx * Math.min(sx, sy) });
    } else if (t instanceof Ellipse) t.set({ rx: t.rx * sx, ry: t.ry * sy, scaleX: 1, scaleY: 1 });
    t.setCoords();
  }

  // ---- snapping and drawing over the page -----------------------------------------------
  private snap(t: any) {
    if (!t || this.adjusting || t instanceof Connector) return;
    const z = this.canvas.getZoom(), th = 7 / z;
    const W = this.size.w, H = this.size.h;
    if (this.doc.grid && this.pageBg.pcGrid) {
      const g = this.pageBg.pcGrid, r = t.getBoundingRect();
      const dx = Math.round(r.left / g) * g - r.left, dy = Math.round(r.top / g) * g - r.top;
      if (Math.abs(dx) < th * 1.5) t.set({ left: t.left + dx });
      if (Math.abs(dy) < th * 1.5) t.set({ top: t.top + dy });
      t.setCoords();
      return;
    }
    const xs = [0, W, W / 2], ys = [0, H, H / 2];
    const active = new Set(this.canvas.getActiveObjects());
    for (const o of this.objects()) {
      if (active.has(o) || o === t || o instanceof Connector || o instanceof Pin) continue;
      const r = o.getBoundingRect();
      xs.push(r.left, r.left + r.width, r.left + r.width / 2);
      ys.push(r.top, r.top + r.height, r.top + r.height / 2);
    }
    const r = t.getBoundingRect();
    const best = (vals: number[], cands: number[]) => {
      let b: { d: number; at: number } | null = null;
      for (const v of vals) for (const c of cands) { const d = c - v; if (Math.abs(d) < th && (!b || Math.abs(d) < Math.abs(b.d))) b = { d, at: c }; }
      return b;
    };
    const bx = best([r.left, r.left + r.width, r.left + r.width / 2], xs);
    const by = best([r.top, r.top + r.height, r.top + r.height / 2], ys);
    this.guides = [];
    if (bx) { t.set({ left: t.left + bx.d }); this.guides.push({ x: bx.at }); }
    if (by) { t.set({ top: t.top + by.d }); this.guides.push({ y: by.at }); }
    if (bx || by) t.setCoords();
  }
  private overlayDrawn = false;
  private drawOverlay() {
    const ctx = this.canvas.getTopContext?.() || (this.canvas as any).contextTop;
    if (!ctx) return;
    const v = this.canvas.viewportTransform!;
    // Clear what was drawn last time (only when we drew something, so the text cursor is left alone).
    const busy = this.guides.length > 0 || !!this.linkFrom;
    if (busy || this.overlayDrawn) this.canvas.clearContext(ctx);
    this.overlayDrawn = busy;
    if (this.guides.length) {
      ctx.save();
      ctx.strokeStyle = '#ff3d7f'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      for (const g of this.guides) {
        ctx.beginPath();
        if (g.x !== undefined) { const x = g.x * v[0] + v[4]; ctx.moveTo(x, 0); ctx.lineTo(x, this.canvas.getHeight()); }
        else { const y = g.y! * v[3] + v[5]; ctx.moveTo(0, y); ctx.lineTo(this.canvas.getWidth(), y); }
        ctx.stroke();
      }
      ctx.restore();
    }
    if (this.linkFrom) {
      const l = this.linkFrom;
      const a = l.obj ? l.obj.getCenterPoint() : l.start;
      ctx.save();
      ctx.strokeStyle = '#3d8bff'; ctx.lineWidth = 3; ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.moveTo(a.x * v[0] + v[4], a.y * v[3] + v[5]); ctx.lineTo(l.now.x * v[0] + v[4], l.now.y * v[3] + v[5]); ctx.stroke();
      ctx.restore();
    }
  }

  // ---- drag and drop files ---------------------------------------------------------------
  private setupDrop() {
    const el = this.host;
    el.addEventListener('dragover', e => {
      if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('drop-over'); }
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop-over'));
    el.addEventListener('drop', e => {
      el.classList.remove('drop-over');
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      if (files.some(f => /\.plancraft$/i.test(f.name))) { this.onDropProject(files.find(f => /\.plancraft$/i.test(f.name))!); return; }
      const pics = files.filter(f => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/i.test(f.name));
      if (!pics.length) { this.onMessage('Only pictures (JPG, PNG, GIF, WebP) can be dropped here.', 'error'); return; }
      const rect = this.canvas.upperCanvasEl.getBoundingClientRect();
      const p = util.transformPoint(new Point(e.clientX - rect.left, e.clientY - rect.top), util.invertTransform(this.canvas.viewportTransform!));
      void this.placePictures(pics, p);
    });
  }
  onDropProject: (f: File) => void = () => {};

  // ---- thumbnails and export -------------------------------------------------------------
  async renderPage(page: Page, scale: number, background = true): Promise<HTMLCanvasElement> {
    const W = Math.round(this.size.w * scale), H = Math.round(this.size.h * scale);
    const el = document.createElement('canvas');
    const sc = new StaticCanvas(el, { width: W, height: H, enableRetinaScaling: false, renderOnAddRemove: false, backgroundColor: background ? page.bg || '#fff' : undefined } as any);
    sc.setZoom(scale);
    const objects = page.json?.objects || [];
    await ensureFonts(fontsIn(objects));
    const objs = await util.enlivenObjects<FabricObject>(objects);
    objs.forEach(o => sc.add(o));
    renderState.exporting = true;
    try { sc.renderAll(); } finally { renderState.exporting = false; }
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    out.getContext('2d')!.drawImage(sc.getElement(), 0, 0);
    sc.dispose();
    return out;
  }
  private async makeThumb(i: number) {
    const p = this.doc.pages[i];
    if (!p) return;
    if (i === this.current) this.flush();
    const s = 160 / Math.max(this.size.w, this.size.h);
    try { p.thumb = (await this.renderPage(p, s)).toDataURL('image/png'); } catch { /* keep the old one */ }
    this.onPages();
  }
  async makeThumbs() { for (let i = 0; i < this.doc.pages.length; i++) await this.makeThumb(i); }
}

export type { BoxShape };
