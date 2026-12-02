// PlanCraft's own canvas objects:
//  - Box: text with an optional shape around it (label, sticky note, mind-map node, marker).
//  - PicFrame: a picture cropped to a rectangle (or an empty frame waiting for a picture).
//  - Connector: a line or arrow. Each end is either free or joined to another object, and
//    joined ends follow that object when it moves.
//  - Pin: the dot at the end of an annotation's line.
//  - Swatch: a colour sample with its colour code written underneath (mood boards).

import { Textbox, Rect, Circle, FabricObject, Point, Control, util, classRegistry, controlsUtils } from 'fabric';
import { getAsset, type Asset } from './assets';
import { newId } from './util';

FabricObject.customProperties = ['pcId', 'pcType', 'pcLocked', 'pcRole', 'pcParent', 'pcBranch', 'pcOwner'];

// True while drawing for an export or thumbnail (no on-screen hints).
export const renderState = { exporting: false };

// ---------------------------------------------------------------------------------------------
export type BoxShape = 'none' | 'rect' | 'round' | 'pill' | 'ellipse' | 'note' | 'diamond';

export class Box extends Textbox {
  static type = 'Box';
  static customProperties = ['pcShape', 'pcFill', 'pcStroke', 'pcStrokeW', 'pcPadF', 'pcShadow', 'pcAuto', 'pcMaxW', 'pcHint'];
  /** Grey words shown on screen (never exported) while the box is empty, such as "Type a label". */
  declare pcHint: string;
  declare pcShape: BoxShape;
  declare pcFill: string;
  declare pcStroke: string;
  declare pcStrokeW: number;
  declare pcPadF: number;
  declare pcShadow: boolean;
  declare pcAuto: boolean;
  declare pcMaxW: number;
  declare pcId: string;
  declare pcType: string;
  declare pcRole: string;
  declare pcParent: string;
  declare pcBranch: string;
  declare pcOwner: string;

  constructor(text: string, options: any = {}) {
    super(text, { objectCaching: false, originX: 'center', originY: 'center', splitByGrapheme: false, ...options });
    this.pcType = 'box';
    this.pcId ??= newId();
    this.pcShape ??= 'none';
    this.pcFill ??= '#ffffff';
    this.pcStroke ??= '#1f2937';
    this.pcStrokeW ??= 0;
    this.pcPadF ??= 0;
    this.pcShadow ??= false;
    this.pcAuto ??= false;
    this.pcMaxW ??= 0;
    this.pcHint ??= '';
  }

  isBlank() { return !(this.text || '').trim(); }
  private hintWidth() {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = `${this.fontStyle || 'normal'} ${this.fontWeight || 'normal'} ${this.fontSize}px "${this.fontFamily}"`;
    return ctx.measureText(this.pcHint).width;
  }

  /** Space between the text and the shape around it (page units). */
  pad() { return this.fontSize * (this.pcPadF || 0); }

  /** Make the box as wide as its longest line (up to pcMaxW), for labels and mind-map nodes. */
  fit() {
    if (!this.pcAuto) return;
    const max = this.pcMaxW || this.fontSize * 12;
    this.set({ width: max });
    this.initDimensions();
    let tw = 0;
    for (let i = 0; i < this._textLines.length; i++) tw = Math.max(tw, this.getLineWidth(i));
    if (this.pcHint && this.isBlank()) tw = Math.max(tw, this.hintWidth());
    this.set({ width: Math.max(this.fontSize * 0.8, Math.ceil(tw) + 2) });
    this.initDimensions();
    this.setCoords();
  }

  _render(ctx: CanvasRenderingContext2D) {
    super._render(ctx);
    if (!this.pcHint || !this.isBlank() || this.isEditing || renderState.exporting) return;
    ctx.save();
    ctx.font = `${this.fontStyle || 'normal'} ${this.fontWeight || 'normal'} ${this.fontSize}px "${this.fontFamily}"`;
    ctx.fillStyle = (this.fill as string) || '#0f172a';
    ctx.globalAlpha = 0.42;
    ctx.textBaseline = 'top';
    const a = this.textAlign;
    ctx.textAlign = a === 'center' ? 'center' : a === 'right' ? 'right' : 'left';
    const x = a === 'center' ? 0 : a === 'right' ? this.width / 2 : -this.width / 2;
    ctx.fillText(this.pcHint, x, -this.height / 2 + this.fontSize * 0.1, Math.max(this.width, 1));
    ctx.restore();
  }

  shapePath(ctx: CanvasRenderingContext2D) {
    const p = this.pad(), w = this.width + 2 * p, h = this.height + 2 * p, x = -w / 2, y = -h / 2;
    ctx.beginPath();
    switch (this.pcShape) {
      case 'rect': ctx.rect(x, y, w, h); break;
      case 'round': ctx.roundRect(x, y, w, h, Math.min(w, h) * 0.2); break;
      case 'pill': ctx.roundRect(x, y, w, h, Math.min(w, h) / 2); break;
      case 'ellipse': ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); break;
      case 'diamond': ctx.moveTo(0, y); ctx.lineTo(w / 2, 0); ctx.lineTo(0, -y); ctx.lineTo(x, 0); ctx.closePath(); break;
      case 'note': { const f = Math.min(w, h) * 0.16; ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - f); ctx.lineTo(x + w - f, y + h); ctx.lineTo(x, y + h); ctx.closePath(); break; }
    }
  }

  _renderBackground(ctx: CanvasRenderingContext2D) {
    if (this.pcShape !== 'none') {
      const fill = this.pcFill && this.pcFill !== 'transparent';
      const line = this.pcStrokeW > 0 && this.pcStroke && this.pcStroke !== 'transparent';
      if (fill || line) {
        ctx.save();
        this.shapePath(ctx);
        if (fill) {
          if (this.pcShadow) {
            const z = (this.canvas?.getZoom() || 1) * (this.scaleX || 1);
            ctx.shadowColor = 'rgba(15,23,42,0.22)'; ctx.shadowBlur = this.fontSize * 0.6 * z; ctx.shadowOffsetY = this.fontSize * 0.18 * z;
          }
          ctx.fillStyle = this.pcFill; ctx.fill();
          ctx.shadowColor = 'transparent';
          if (this.pcShape === 'note') {
            // The folded corner.
            const p = this.pad(), w = this.width + 2 * p, h = this.height + 2 * p, f = Math.min(w, h) * 0.16;
            ctx.beginPath(); ctx.moveTo(w / 2, h / 2 - f); ctx.lineTo(w / 2 - f, h / 2 - f); ctx.lineTo(w / 2 - f, h / 2); ctx.closePath();
            ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fill();
            this.shapePath(ctx);
          }
        }
        if (line) { ctx.lineWidth = this.pcStrokeW; ctx.strokeStyle = this.pcStroke; ctx.lineJoin = 'round'; ctx.stroke(); }
        ctx.restore();
      }
    }
    super._renderBackground(ctx);
  }

  /** Scene rectangle of the shape (used to join connectors to its edge). */
  outline() {
    const r = this.getBoundingRect(), p = this.pad() * Math.max(this.scaleX || 1, this.scaleY || 1);
    return { left: r.left - p, top: r.top - p, width: r.width + 2 * p, height: r.height + 2 * p };
  }
}
classRegistry.setClass(Box);

// ---------------------------------------------------------------------------------------------
const cleanCache = new Map<string, HTMLCanvasElement>();
/** A sketch photo made clearer: grey, whiter paper, darker pencil. */
export function cleanSketch(a: Asset): HTMLCanvasElement {
  let c = cleanCache.get(a.id);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = a.w; c.height = a.h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(a.img, 0, 0);
  const d = x.getImageData(0, 0, a.w, a.h), px = d.data;
  // Levels from the picture itself: the paper colour becomes white.
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) hist[Math.round(px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114)]++;
  const total = px.length / 4;
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.01) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.35) { hi = v; break; } }
  hi = Math.max(hi - 12, lo + 40);
  for (let i = 0; i < px.length; i += 4) {
    const l = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
    let v = (l - lo) / (hi - lo);
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    v = Math.pow(v, 1.6) * 255;
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  x.putImageData(d, 0, 0);
  cleanCache.set(a.id, c);
  return c;
}

export class PicFrame extends Rect {
  static type = 'PicFrame';
  static customProperties = ['pcAsset', 'pcZoom', 'pcPanX', 'pcPanY', 'pcClean', 'pcRadius', 'pcHint'];
  declare pcAsset: string | null;
  declare pcZoom: number;
  declare pcPanX: number;
  declare pcPanY: number;
  declare pcClean: boolean;
  declare pcRadius: number;
  declare pcHint: string;
  declare pcRole: string;
  declare pcId: string;
  declare pcType: string;
  pcAdjust = false;

  constructor(options: any = {}) {
    super({ objectCaching: false, strokeUniform: true, originX: 'center', originY: 'center', fill: '#eef1f6', stroke: '', strokeWidth: 0, ...options });
    this.pcType = 'picture';
    this.pcId ??= newId();
    this.pcAsset ??= null;
    this.pcZoom ??= 1;
    this.pcPanX ??= 0;
    this.pcPanY ??= 0;
    this.pcClean ??= false;
    this.pcRadius ??= 0;
    this.pcHint ??= '';
  }

  /** How the picture sits in the frame: draw size and how far it can slide each way. */
  pictureBox(a: { w: number; h: number }) {
    const s = Math.max(this.width / a.w, this.height / a.h) * (this.pcZoom || 1);
    const dw = a.w * s, dh = a.h * s;
    return { dw, dh, slackX: (dw - this.width) / 2, slackY: (dh - this.height) / 2 };
  }

  _render(ctx: CanvasRenderingContext2D) {
    const w = this.width, h = this.height, r = Math.min(this.pcRadius || 0, w / 2, h / 2);
    const a = getAsset(this.pcAsset);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, r);
    if (a) {
      ctx.save();
      if (this.pcAdjust && !renderState.exporting) {
        // While adjusting, show the whole picture faintly so you can see what is cropped off.
        const b = this.pictureBox(a);
        ctx.globalAlpha = 0.3;
        ctx.drawImage(this.pcClean ? cleanSketch(a) : a.img, -w / 2 - b.slackX * (1 + this.pcPanX), -h / 2 - b.slackY * (1 + this.pcPanY), b.dw, b.dh);
        ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, r);
      }
      ctx.clip();
      const b = this.pictureBox(a);
      ctx.drawImage(this.pcClean ? cleanSketch(a) : a.img, -w / 2 - b.slackX * (1 + this.pcPanX), -h / 2 - b.slackY * (1 + this.pcPanY), b.dw, b.dh);
      ctx.restore();
    } else {
      ctx.fillStyle = (this.fill as string) || '#eef1f6';
      ctx.fill();
      if (!renderState.exporting) {
        const z = this.canvas?.getZoom() || 1;
        ctx.setLineDash([8 / z, 6 / z]); ctx.lineWidth = 1.5 / z; ctx.strokeStyle = '#94a3b8'; ctx.stroke(); ctx.setLineDash([]);
        const fs = Math.max(11 / z, Math.min(w * 0.055, h * 0.075, 30));
        ctx.fillStyle = '#64748b'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        // Picture symbol.
        const s = fs * 1.6;
        ctx.lineWidth = Math.max(1.2 / z, fs * 0.09); ctx.strokeStyle = '#94a3b8';
        ctx.beginPath(); ctx.roundRect(-s / 2, -fs * 0.9 - s * 0.7, s, s * 0.75, s * 0.1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-s / 2 + s * 0.12, -fs * 0.9 - s * 0.1); ctx.lineTo(-s * 0.05, -fs * 0.9 - s * 0.42); ctx.lineTo(s * 0.12, -fs * 0.9 - s * 0.22); ctx.lineTo(s * 0.38, -fs * 0.9 - s * 0.45); ctx.stroke();
        ctx.font = `600 ${fs}px Lexend, system-ui, sans-serif`;
        ctx.fillText(this.pcHint || 'Double-click to add a picture', 0, fs * 0.25, w * 0.92);
      }
    }
    if (this.strokeWidth && this.stroke) {
      ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, r);
      ctx.lineWidth = this.strokeWidth; ctx.strokeStyle = this.stroke as string; ctx.stroke();
    }
    ctx.restore();
  }
}
classRegistry.setClass(PicFrame);

// ---------------------------------------------------------------------------------------------
export class Swatch extends Rect {
  static type = 'Swatch';
  static customProperties = ['pcName'];
  declare pcName: string;
  declare pcId: string;
  declare pcType: string;
  constructor(options: any = {}) {
    super({ objectCaching: false, originX: 'center', originY: 'center', strokeWidth: 0, ...options });
    this.pcType = 'swatch';
    this.pcId ??= newId();
    this.pcName ??= '';
  }
  _render(ctx: CanvasRenderingContext2D) {
    const w = this.width, h = this.height, lab = w * 0.32, ch = h - lab;
    ctx.save();
    ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, ch, w * 0.1);
    ctx.fillStyle = this.fill as string; ctx.fill();
    ctx.lineWidth = Math.max(1, w * 0.012); ctx.strokeStyle = 'rgba(15,23,42,0.18)'; ctx.stroke();
    const fs = w * 0.13;
    ctx.fillStyle = '#1f2937'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = `600 ${fs}px Lexend, system-ui, sans-serif`;
    ctx.fillText(String(this.fill).toUpperCase(), 0, -h / 2 + ch + fs * 0.35, w);
    if (this.pcName) { ctx.font = `400 ${fs * 0.85}px Lexend, system-ui, sans-serif`; ctx.fillStyle = '#475569'; ctx.fillText(this.pcName, 0, -h / 2 + ch + fs * 1.5, w); }
    ctx.restore();
  }
}
classRegistry.setClass(Swatch);

// ---------------------------------------------------------------------------------------------
export class Pin extends Circle {
  static type = 'Pin';
  declare pcId: string;
  declare pcType: string;
  declare pcOwner: string;
  constructor(options: any = {}) {
    super({ radius: 9, fill: '#e11d48', stroke: '#ffffff', strokeWidth: 3, originX: 'center', originY: 'center', hasControls: false, hasBorders: false, objectCaching: false, ...options });
    this.pcType = 'pin';
    this.pcId ??= newId();
  }
}
classRegistry.setClass(Pin);

// ---------------------------------------------------------------------------------------------
export type Curve = 'straight' | 'curved' | 'elbow';
export type Head = 'none' | 'arrow' | 'dot';

function endControl(which: 'A' | 'B') {
  return new Control({
    positionHandler: (_dim, finalMatrix, o: any) => util.transformPoint(new Point(o[`pc${which}x`], o[`pc${which}y`]), finalMatrix),
    actionHandler: controlsUtils.wrapWithFireEvent('modifyConnector' as any, (_e: any, t: any, x: number, y: number) => {
      const o = t.target as Connector;
      const [a, b] = o.ends();
      const p = new Point(x, y);
      if (which === 'A') { o.pcFrom = ''; o.setEnds(p, b); } else { o.pcTo = ''; o.setEnds(a, p); }
      o.pcDragEnd = which;
      return true;
    }) as any,
    cursorStyle: 'crosshair',
    actionName: 'modifyConnector',
    render: controlsUtils.renderCircleControl,
    sizeX: 14, sizeY: 14,
  } as any);
}

export class Connector extends FabricObject {
  static type = 'Connector';
  static customProperties = ['pcFrom', 'pcTo', 'pcAx', 'pcAy', 'pcBx', 'pcBy', 'pcCurve', 'pcHeadA', 'pcHeadB'];
  declare pcFrom: string;
  declare pcTo: string;
  declare pcAx: number;
  declare pcAy: number;
  declare pcBx: number;
  declare pcBy: number;
  declare pcCurve: Curve;
  declare pcHeadA: Head;
  declare pcHeadB: Head;
  declare pcId: string;
  declare pcType: string;
  declare pcOwner: string;
  pcDragEnd: '' | 'A' | 'B' = '';

  static createControls() { return { controls: { a: endControl('A'), b: endControl('B') } }; }

  constructor(options: any = {}) {
    super({
      objectCaching: false, originX: 'center', originY: 'center', hasBorders: false, lockRotation: true, lockScalingX: true, lockScalingY: true,
      stroke: '#334155', strokeWidth: 4, fill: '', strokeLineCap: 'round', ...options,
    });
    this.pcType = 'connector';
    this.pcId ??= newId();
    this.pcFrom ??= '';
    this.pcTo ??= '';
    this.pcAx ??= -50; this.pcAy ??= 0; this.pcBx ??= 50; this.pcBy ??= 0;
    this.pcCurve ??= 'straight';
    this.pcHeadA ??= 'none';
    this.pcHeadB ??= 'arrow';
  }

  /** The two ends in page coordinates. */
  ends(): [Point, Point] {
    const c = this.getCenterPoint();
    return [new Point(c.x + this.pcAx, c.y + this.pcAy), new Point(c.x + this.pcBx, c.y + this.pcBy)];
  }

  /** Points describing the line (local or scene, depending on a and b). */
  static route(curve: Curve, a: Point, b: Point): { kind: 'line' | 'bezier' | 'poly'; pts: Point[] } {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (curve === 'curved') {
      const horiz = Math.abs(dx) >= Math.abs(dy);
      const c1 = horiz ? new Point(a.x + dx * 0.5, a.y) : new Point(a.x, a.y + dy * 0.5);
      const c2 = horiz ? new Point(b.x - dx * 0.5, b.y) : new Point(b.x, b.y - dy * 0.5);
      return { kind: 'bezier', pts: [a, c1, c2, b] };
    }
    if (curve === 'elbow') {
      if (Math.abs(dx) >= Math.abs(dy)) { const mx = a.x + dx / 2; return { kind: 'poly', pts: [a, new Point(mx, a.y), new Point(mx, b.y), b] }; }
      const my = a.y + dy / 2; return { kind: 'poly', pts: [a, new Point(a.x, my), new Point(b.x, my), b] };
    }
    return { kind: 'line', pts: [a, b] };
  }

  headSize() { return Math.max(12, this.strokeWidth * 3.6); }

  setEnds(a: Point, b: Point) {
    const r = Connector.route(this.pcCurve, a, b);
    const m = this.headSize() + this.strokeWidth + 6;
    const xs = r.pts.map(p => p.x), ys = r.pts.map(p => p.y);
    const minX = Math.min(...xs) - m, maxX = Math.max(...xs) + m, minY = Math.min(...ys) - m, maxY = Math.max(...ys) + m;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    this.set({ width: maxX - minX, height: maxY - minY, angle: 0, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0 });
    this.setPositionByOrigin(new Point(cx, cy), 'center', 'center');
    this.pcAx = a.x - cx; this.pcAy = a.y - cy; this.pcBx = b.x - cx; this.pcBy = b.y - cy;
    this.setCoords();
  }

  _render(ctx: CanvasRenderingContext2D) {
    const a = new Point(this.pcAx, this.pcAy), b = new Point(this.pcBx, this.pcBy);
    const r = Connector.route(this.pcCurve, a, b);
    const hs = this.headSize();
    // Shorten the line under arrowheads so the tip stays sharp.
    const pts = r.pts.map(p => new Point(p.x, p.y));
    const trim = (end: Point, from: Point, head: Head) => {
      if (head !== 'arrow') return end;
      const d = end.subtract(from), len = Math.hypot(d.x, d.y) || 1;
      return end.subtract(d.scalarMultiply((hs * 0.7) / len));
    };
    const n = pts.length;
    const startFrom = pts[1], endFrom = pts[n - 2];
    pts[0] = trim(pts[0], startFrom, this.pcHeadA);
    pts[n - 1] = trim(pts[n - 1], endFrom, this.pcHeadB);
    ctx.save();
    ctx.lineWidth = this.strokeWidth;
    ctx.strokeStyle = this.stroke as string;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (this.strokeDashArray?.length) ctx.setLineDash(this.strokeDashArray);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (r.kind === 'bezier') ctx.bezierCurveTo(pts[1].x, pts[1].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);
    else for (let i = 1; i < n; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = this.stroke as string;
    const head = (tip: Point, from: Point, kind: Head) => {
      if (kind === 'none') return;
      if (kind === 'dot') { ctx.beginPath(); ctx.arc(tip.x, tip.y, Math.max(4, this.strokeWidth * 1.6), 0, Math.PI * 2); ctx.fill(); return; }
      const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(tip.x - hs * Math.cos(ang - 0.45), tip.y - hs * Math.sin(ang - 0.45));
      ctx.lineTo(tip.x - hs * Math.cos(ang + 0.45), tip.y - hs * Math.sin(ang + 0.45));
      ctx.closePath(); ctx.fill();
    };
    head(r.pts[0], startFrom, this.pcHeadA);
    head(r.pts[n - 1], endFrom, this.pcHeadB);
    ctx.restore();
  }

  /** Is a page point on (or very near) the line? */
  pcHit(p: Point, tol: number) {
    const [a, b] = this.ends();
    const r = Connector.route(this.pcCurve, a, b);
    let pts = r.pts;
    if (r.kind === 'bezier') {
      const [p0, p1, p2, p3] = r.pts; pts = [];
      for (let i = 0; i <= 32; i++) {
        const t = i / 32, u = 1 - t;
        pts.push(new Point(u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y));
      }
    }
    const tl = tol + this.strokeWidth / 2;
    for (let i = 1; i < pts.length; i++) if (distToSeg(p, pts[i - 1], pts[i]) <= tl) return true;
    return false;
  }
}
classRegistry.setClass(Connector);

function distToSeg(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  let t = l ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Where a line from the middle of a rectangle towards `toward` leaves the rectangle. */
export function edgePoint(r: { left: number; top: number; width: number; height: number }, toward: Point, gap = 0): Point {
  const c = new Point(r.left + r.width / 2, r.top + r.height / 2);
  const d = toward.subtract(c);
  const hw = r.width / 2 + gap, hh = r.height / 2 + gap;
  if (!d.x && !d.y) return c;
  const s = Math.min(d.x ? hw / Math.abs(d.x) : Infinity, d.y ? hh / Math.abs(d.y) : Infinity);
  if (s >= 1) return c; // the other end is inside this rectangle
  return c.add(d.scalarMultiply(s));
}
