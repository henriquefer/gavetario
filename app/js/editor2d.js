/*
 * Gavetário — 2D editor (top view). The drawer front is at the bottom.
 */
(function (root) {
  'use strict';
  const G = root.Gav = root.Gav || {};

  const COL = {
    bg: '#f3f1ec', drawer: '#fdfcf9', drawerEdge: '#3b3a36', grid: 'rgba(60,50,30,0.06)', grid2: 'rgba(60,50,30,0.12)',
    accent: '#ff7a1a', accentSoft: 'rgba(255,122,26,0.16)', zone: '#e05a47', text: '#2a2925', muted: '#7d786d',
    guide: '#1d8bd6', cellLine: 'rgba(60,50,30,0.22)'
  };

  const fmt = v => G.fmtNum(v);
  const t = (k, p) => G.t(k, p);

  function mix(hex, t) { // mix with white
    const n = parseInt(hex.slice(1), 16);
    const r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    const m = c => Math.round(c + (255 - c) * t);
    return `rgb(${m(r)},${m(g)},${m(b)})`;
  }
  function darken(hex, t) {
    const n = parseInt(hex.slice(1), 16);
    const m = c => Math.round(c * (1 - t));
    return `rgb(${m(n >> 16 & 255)},${m(n >> 8 & 255)},${m(n & 255)})`;
  }

  class Editor2D {
    constructor(canvas, app) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.app = app;
      this.tool = 'select';
      this.splitAxis = 'x';
      this.zoom = 1;
      this.pan = [0, 0];
      this.w = 400; this.h = 300;
      this.hover = null;
      this.drag = null;
      this.preview = null;
      this.guides = [];
      this.mouse = null;
      this.space = false;
      this._hatch = null;
      this._events();
    }

    get model() { return this.app.model; }

    resize(w, h) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = w; this.h = h; this.dpr = dpr;
      this.cv.width = Math.max(1, Math.round(w * dpr));
      this.cv.height = Math.max(1, Math.round(h * dpr));
      this.cv.style.width = w + 'px';
      this.cv.style.height = h + 'px';
      this.draw();
    }

    view() {
      const W = this.model.drawer.w, D = this.model.drawer.d;
      const m = this.w < 500 ? 34 : 56;
      const s0 = Math.max(0.02, Math.min((this.w - 2 * m) / W, (this.h - 2 * m) / D));
      const s = s0 * this.zoom;
      return { s, W, D, ox: (this.w - W * s) / 2 + this.pan[0], oy: (this.h - D * s) / 2 + this.pan[1] };
    }
    X(x) { return this.v.ox + x * this.v.s; }
    Y(y) { return this.v.oy + (this.v.D - y) * this.v.s; }
    toMM(px, py) { return [(px - this.v.ox) / this.v.s, this.v.D - (py - this.v.oy) / this.v.s]; }

    fit() { this.zoom = 1; this.pan = [0, 0]; this.draw(); }

    setTool(t) {
      this.tool = t;
      this.preview = null;
      this.cv.dataset.tool = t;
      this.draw();
      if (this.app.onTool) this.app.onTool(t);
    }

    /* ---------- hit testing ---------- */

    zoneHandles(z) {
      const x0 = this.X(z.x), x1 = this.X(z.x + z.w), y0 = this.Y(z.y + z.d), y1 = this.Y(z.y);
      const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
      return [
        ['nw', x0, y0], ['n', xm, y0], ['ne', x1, y0], ['e', x1, ym],
        ['se', x1, y1], ['s', xm, y1], ['sw', x0, y1], ['w', x0, ym]
      ];
    }

    hitTest(px, py) {
      const app = this.app, model = this.model, v = this.v;
      const [mx, my] = this.toMM(px, py);
      const sel = app.sel;
      if (sel && sel.kind === 'zone' && model.zones[sel.index]) {
        for (const [h, hx, hy] of this.zoneHandles(model.zones[sel.index])) {
          if (Math.abs(px - hx) <= 7 && Math.abs(py - hy) <= 7) return { kind: 'zoneHandle', index: sel.index, handle: h };
        }
      }
      // drawer handles (right side and back)
      const nearR = px >= this.X(v.W) - 3 && px <= this.X(v.W) + 12 && my >= 0 && my <= v.D;
      const nearB = py <= this.Y(v.D) + 3 && py >= this.Y(v.D) - 12 && mx >= 0 && mx <= v.W;
      if (nearR && nearB) return { kind: 'drawer', which: 'wd' };
      if (nearR) return { kind: 'drawer', which: 'w' };
      if (nearB) return { kind: 'drawer', which: 'd' };
      for (let i = model.zones.length - 1; i >= 0; i--) {
        const z = model.zones[i];
        if (mx >= z.x && mx <= z.x + z.w && my >= z.y && my <= z.y + z.d) return { kind: 'zone', index: i };
      }
      const lay = app.res.layout;
      let best = null, bd = 6;
      for (const d of lay.dividers) {
        const inRange = d.axis === 'x' ? (my >= d.a && my <= d.b) : (mx >= d.a && mx <= d.b);
        if (!inRange) continue;
        const dist = d.axis === 'x' ? Math.abs(px - this.X(d.pos)) : Math.abs(py - this.Y(d.pos));
        if (dist < bd) { bd = dist; best = d; }
      }
      if (best) return { kind: 'divider', parentId: best.parent.id, i: best.i, axis: best.axis, d: best };
      for (const lf of lay.leaves) {
        if (mx >= lf.x && mx <= lf.x + lf.w && my >= lf.y && my <= lf.y + lf.d) return { kind: 'leaf', id: lf.node.id, leaf: lf };
      }
      return null;
    }

    /* ---------- snapping ---------- */

    snapCandidates(axis, exclude) {
      const model = this.model, lay = this.app.res.layout;
      const L = axis === 'x' ? model.drawer.w : model.drawer.d;
      const c = [0, L];
      for (const d of lay.dividers) {
        if (d.axis !== axis) continue;
        if (exclude && exclude.divider && exclude.divider.parent === d.parent && exclude.divider.i === d.i) continue;
        c.push(d.pos);
      }
      model.zones.forEach((z, i) => {
        if (exclude && exclude.zone === i) return;
        if (axis === 'x') c.push(z.x, z.x + z.w); else c.push(z.y, z.y + z.d);
      });
      return c;
    }

    snap(axis, v, exclude, step) {
      const thr = 7 / this.v.s;
      let best = null, bd = thr;
      for (const c of this.snapCandidates(axis, exclude)) {
        const d = Math.abs(c - v);
        if (d < bd) { bd = d; best = c; }
      }
      if (best != null) return { v: best, guide: { axis, pos: best } };
      return { v: Math.round(v / step) * step, guide: null };
    }

    /* ---------- events ---------- */

    _events() {
      const cv = this.cv;
      const pointers = new Map();
      let pinch = null;
      cv.addEventListener('contextmenu', e => e.preventDefault());

      cv.addEventListener('pointerdown', e => {
        cv.focus({ preventScroll: true });
        cv.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
        this.v = this.view();
        if (pointers.size === 2) {
          const [a, b] = Array.from(pointers.values());
          if (this.drag && this.drag.kind !== 'pan') this._cancelDrag();
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], zoom: this.zoom, pan: this.pan.slice() };
          this.drag = { kind: 'pinch' };
          return;
        }
        this._down(e);
      });

      cv.addEventListener('pointermove', e => {
        this.v = this.view();
        if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
        if (this.drag && this.drag.kind === 'pinch' && pointers.size === 2) {
          const [a, b] = Array.from(pointers.values());
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          this._zoomAt(pinch.c[0], pinch.c[1], pinch.zoom * d / pinch.d, pinch.pan);
          this.pan[0] += c[0] - pinch.c[0];
          this.pan[1] += c[1] - pinch.c[1];
          this.draw();
          return;
        }
        this._move(e);
      });

      const up = e => {
        pointers.delete(e.pointerId);
        if (this.drag && this.drag.kind === 'pinch') {
          if (pointers.size === 0) this.drag = null;
          return;
        }
        this._up(e);
      };
      cv.addEventListener('pointerup', up);
      cv.addEventListener('pointercancel', up);
      cv.addEventListener('pointerleave', () => { if (!this.drag) { this.hover = null; this.preview = null; this.mouse = null; this.draw(); } });

      cv.addEventListener('wheel', e => {
        e.preventDefault();
        this.v = this.view();
        const f = Math.exp(-e.deltaY * 0.0015);
        this._zoomAt(e.offsetX, e.offsetY, Math.max(0.3, Math.min(12, this.zoom * f)));
        this.draw();
      }, { passive: false });

      cv.addEventListener('dblclick', e => {
        this.v = this.view();
        const h = this.hitTest(e.offsetX, e.offsetY);
        if (!h) this.fit();
        else if (h.kind === 'leaf' && this.tool === 'select' && this.app.onLeafDblClick) this.app.onLeafDblClick(h.id);
      });
    }

    _zoomAt(px, py, z, basePan) {
      const v0 = this.view();
      const mm = [(px - v0.ox) / v0.s, (py - v0.oy) / v0.s];
      if (basePan) this.pan = basePan.slice();
      this.zoom = z;
      const v1 = this.view();
      this.pan[0] += px - (v1.ox + mm[0] * v1.s);
      this.pan[1] += py - (v1.oy + mm[1] * v1.s);
    }

    _down(e) {
      const app = this.app, model = this.model;
      const px = e.offsetX, py = e.offsetY;
      if (e.button === 1 || e.button === 2 || this.space) {
        this.drag = { kind: 'pan', start: [px, py], pan: this.pan.slice() };
        return;
      }
      const hit = this.hitTest(px, py);
      const [mx, my] = this.toMM(px, py);

      if (hit && hit.kind === 'zoneHandle') {
        app.begin();
        this.drag = { kind: 'zoneResize', index: hit.index, handle: hit.handle, orig: Object.assign({}, model.zones[hit.index]) };
        return;
      }
      if (hit && hit.kind === 'drawer' && this.tool !== 'zone') {
        app.begin();
        this.drag = { kind: 'drawer', which: hit.which, orig: Object.assign({}, model.drawer), start: [mx, my] };
        return;
      }

      if (this.tool === 'zone') {
        if (hit && hit.kind === 'zone') {
          app.select({ kind: 'zone', index: hit.index });
          app.begin();
          this.drag = { kind: 'zoneMove', index: hit.index, start: [mx, my], orig: Object.assign({}, model.zones[hit.index]) };
          return;
        }
        const sx = this.snap('x', mx, null, e.altKey ? 0.1 : 1), sy = this.snap('y', my, null, e.altKey ? 0.1 : 1);
        this.drag = { kind: 'zoneNew', start: [G.clamp(sx.v, 0, model.drawer.w), G.clamp(sy.v, 0, model.drawer.d)], cur: null };
        return;
      }

      if (this.tool === 'split') {
        if (hit && (hit.kind === 'leaf' || hit.kind === 'divider' || hit.kind === 'zone')) {
          const lf = hit.kind === 'leaf' ? hit.leaf : this._leafAt(mx, my);
          if (!lf) return;
          const axis = this._splitAxis(e);
          const pos = this._splitPos(lf, axis, mx, my, e);
          app.begin();
          const at = axis === 'x' ? pos - lf.x : pos - lf.y;
          const kids = G.splitLeaf(model, lf.node.id, axis, at);
          if (!kids) { app.toast(t('ed.tooSmall')); app.discard(); return; }
          app.select({ kind: 'leaf', id: kids[0].id }, true);
          app.changed();
          // keep dragging the new divider
          const lay = app.res.layout;
          const d = lay.dividers.find(dd => dd.parent.kids[dd.i] === kids[0] && dd.parent.kids[dd.i + 1] === kids[1]);
          if (d) this.drag = { kind: 'divider', parentId: d.parent.id, i: d.i, axis: d.axis, noBegin: true };
        }
        return;
      }

      // select tool
      if (!hit) { app.select(null); this.drag = { kind: 'pan', start: [px, py], pan: this.pan.slice(), click: true }; return; }
      if (hit.kind === 'zone') {
        app.select({ kind: 'zone', index: hit.index });
        app.begin();
        this.drag = { kind: 'zoneMove', index: hit.index, start: [mx, my], orig: Object.assign({}, model.zones[hit.index]) };
        return;
      }
      if (hit.kind === 'divider') {
        app.select({ kind: 'divider', parentId: hit.parentId, i: hit.i });
        app.begin();
        this.drag = { kind: 'divider', parentId: hit.parentId, i: hit.i, axis: hit.axis };
        return;
      }
      if (hit.kind === 'leaf') {
        app.select({ kind: 'leaf', id: hit.id });
      }
    }

    _leafAt(mx, my) {
      return this.app.res.layout.leaves.find(lf => mx >= lf.x && mx <= lf.x + lf.w && my >= lf.y && my <= lf.y + lf.d);
    }

    _splitAxis(e) {
      const a = this.splitAxis;
      return e && e.shiftKey ? (a === 'x' ? 'y' : 'x') : a;
    }

    _splitPos(lf, axis, mx, my, e) {
      const raw = axis === 'x' ? mx : my;
      const start = axis === 'x' ? lf.x : lf.y, len = axis === 'x' ? lf.w : lf.d;
      const thr = 7 / this.v.s;
      // snap to existing dividers; otherwise to whole millimetres
      let best = null, bd = thr;
      for (const c of this.snapCandidates(axis)) {
        const d = Math.abs(c - raw);
        if (c > start + G.MIN && c < start + len - G.MIN && d < bd) { bd = d; best = c; }
      }
      // exact half
      const half = start + len / 2;
      if (Math.abs(half - raw) < bd) { bd = Math.abs(half - raw); best = half; }
      if (best != null) return best;
      const step = e && e.altKey ? 0.1 : 1;
      return start + G.clamp(Math.round((raw - start) / step) * step, G.MIN, len - G.MIN);
    }

    _move(e) {
      const app = this.app, model = this.model;
      const px = e.offsetX, py = e.offsetY;
      const [mx, my] = this.toMM(px, py);
      this.mouse = [mx, my];
      const d = this.drag;
      this.guides = [];
      const step = e.altKey ? 0.1 : 1;

      if (!d) {
        const hit = this.hitTest(px, py);
        this.hover = hit;
        this.preview = null;
        let cursor = 'default';
        if (this.space) cursor = 'grab';
        else if (hit && hit.kind === 'zoneHandle') cursor = ({ n: 'ns', s: 'ns', e: 'ew', w: 'ew', ne: 'nesw', sw: 'nesw', nw: 'nwse', se: 'nwse' })[hit.handle] + '-resize';
        else if (hit && hit.kind === 'drawer' && this.tool !== 'zone') cursor = hit.which === 'w' ? 'ew-resize' : hit.which === 'd' ? 'ns-resize' : 'nesw-resize';
        else if (this.tool === 'split') {
          cursor = 'crosshair';
          const lf = this._leafAt(mx, my);
          if (lf) {
            const axis = this._splitAxis(e);
            this.preview = { kind: 'split', leaf: lf, axis, pos: this._splitPos(lf, axis, mx, my, e) };
          }
        } else if (this.tool === 'zone') cursor = hit && hit.kind === 'zone' ? 'move' : 'crosshair';
        else if (hit && hit.kind === 'zone') cursor = 'move';
        else if (hit && hit.kind === 'divider') cursor = hit.axis === 'x' ? 'col-resize' : 'row-resize';
        else if (hit && hit.kind === 'leaf') cursor = 'pointer';
        this.cv.style.cursor = cursor;
        this.draw();
        return;
      }

      if (d.kind === 'pan') {
        this.pan = [d.pan[0] + px - d.start[0], d.pan[1] + py - d.start[1]];
        if (Math.abs(px - d.start[0]) + Math.abs(py - d.start[1]) > 3) d.click = false;
        this.draw();
        return;
      }

      if (d.kind === 'divider') {
        const lay = app.res.layout;
        const r = lay.rects.get(d.parentId);
        if (!r) return;
        const P = r.node;
        const ax = P.axis === 'x';
        const raw = ax ? mx : my;
        const div = lay.dividers.find(dd => dd.parent === P && dd.i === d.i);
        const sn = this.snap(d.axis, raw, { divider: div }, step);
        let pos = sn.v;
        if (!sn.guide) {
          const sizes = G.resolveSizes(P, ax ? r.w : r.d);
          let before = ax ? r.x : r.y;
          for (let k = 0; k < d.i; k++) before += sizes[k];
          pos = before + Math.round((raw - before) / step) * step;
        } else this.guides.push(sn.guide);
        G.moveDivider(model, d.parentId, d.i, pos);
        d.moved = true;
        app.changed({ live: true });
        return;
      }

      if (d.kind === 'zoneMove') {
        const o = d.orig, W = model.drawer.w, D = model.drawer.d;
        let nx = o.x + (mx - d.start[0]), ny = o.y + (my - d.start[1]);
        // snap either side to references
        const sx0 = this.snap('x', nx, { zone: d.index }, step), sx1 = this.snap('x', nx + o.w, { zone: d.index }, step);
        if (sx1.guide && (!sx0.guide || Math.abs(sx1.v - (nx + o.w)) < Math.abs(sx0.v - nx))) { nx = sx1.v - o.w; this.guides.push(sx1.guide); }
        else { nx = sx0.v; if (sx0.guide) this.guides.push(sx0.guide); }
        const sy0 = this.snap('y', ny, { zone: d.index }, step), sy1 = this.snap('y', ny + o.d, { zone: d.index }, step);
        if (sy1.guide && (!sy0.guide || Math.abs(sy1.v - (ny + o.d)) < Math.abs(sy0.v - ny))) { ny = sy1.v - o.d; this.guides.push(sy1.guide); }
        else { ny = sy0.v; if (sy0.guide) this.guides.push(sy0.guide); }
        const z = model.zones[d.index];
        z.x = G.clamp(nx, 0, W - o.w);
        z.y = G.clamp(ny, 0, D - o.d);
        d.moved = true;
        app.changed({ live: true });
        return;
      }

      if (d.kind === 'zoneResize') {
        const o = d.orig, z = model.zones[d.index], W = model.drawer.w, D = model.drawer.d;
        let x0 = o.x, x1 = o.x + o.w, y0 = o.y, y1 = o.y + o.d;
        const h = d.handle;
        if (h.includes('w')) { const s = this.snap('x', mx, { zone: d.index }, step); x0 = G.clamp(s.v, 0, x1 - 2); if (s.guide) this.guides.push(s.guide); }
        if (h.includes('e')) { const s = this.snap('x', mx, { zone: d.index }, step); x1 = G.clamp(s.v, x0 + 2, W); if (s.guide) this.guides.push(s.guide); }
        if (h.includes('s')) { const s = this.snap('y', my, { zone: d.index }, step); y0 = G.clamp(s.v, 0, y1 - 2); if (s.guide) this.guides.push(s.guide); }
        if (h.includes('n')) { const s = this.snap('y', my, { zone: d.index }, step); y1 = G.clamp(s.v, y0 + 2, D); if (s.guide) this.guides.push(s.guide); }
        Object.assign(z, { x: x0, y: y0, w: x1 - x0, d: y1 - y0 });
        d.moved = true;
        app.changed({ live: true });
        return;
      }

      if (d.kind === 'zoneNew') {
        const sx = this.snap('x', mx, null, step), sy = this.snap('y', my, null, step);
        if (sx.guide) this.guides.push(sx.guide);
        if (sy.guide) this.guides.push(sy.guide);
        d.cur = [G.clamp(sx.v, 0, model.drawer.w), G.clamp(sy.v, 0, model.drawer.d)];
        this.draw();
        return;
      }

      if (d.kind === 'drawer') {
        const o = d.orig;
        if (d.which.includes('w')) model.drawer.w = Math.round(G.clamp(o.w + (mx - d.start[0]), 40, 2000) / step) * step;
        if (d.which.includes('d')) model.drawer.d = Math.round(G.clamp(o.d + (my - d.start[1]), 40, 2000) / step) * step;
        G.clampZones(model);
        d.moved = true;
        app.changed({ live: true, drawer: true });
      }
    }

    _up(e) {
      const app = this.app, model = this.model, d = this.drag;
      this.drag = null;
      this.guides = [];
      if (!d) return;
      if (d.kind === 'zoneNew' && d.cur) {
        const x0 = Math.min(d.start[0], d.cur[0]), x1 = Math.max(d.start[0], d.cur[0]);
        const y0 = Math.min(d.start[1], d.cur[1]), y1 = Math.max(d.start[1], d.cur[1]);
        if (x1 - x0 >= 2 && y1 - y0 >= 2) {
          app.begin();
          model.zones.push({ x: x0, y: y0, w: x1 - x0, d: y1 - y0 });
          app.select({ kind: 'zone', index: model.zones.length - 1 }, true);
          app.changed();
        }
      } else if (d.kind === 'pan') {
        // nothing
      } else if (['divider', 'zoneMove', 'zoneResize', 'drawer'].includes(d.kind)) {
        if (!d.moved && !d.noBegin) app.discard();
        app.changed({ final: true });
      }
      this.draw();
    }

    _cancelDrag() {
      this.drag = null;
      this.guides = [];
    }

    /* ---------- drawing ---------- */

    hatch(ctx, color) {
      const key = color;
      if (!this._hatch || this._hatch.key !== key) {
        const c = document.createElement('canvas');
        c.width = c.height = 10;
        const x = c.getContext('2d');
        x.strokeStyle = color;
        x.lineWidth = 1.4;
        x.beginPath();
        x.moveTo(-2, 12); x.lineTo(12, -2);
        x.moveTo(-2, 2); x.lineTo(2, -2);
        x.moveTo(8, 12); x.lineTo(12, 8);
        x.stroke();
        this._hatch = { key, pat: ctx.createPattern(c, 'repeat') };
      }
      return this._hatch.pat;
    }

    pathLoops(ctx, loops) {
      for (const L of loops) {
        ctx.moveTo(this.X(L[0][0]), this.Y(L[0][1]));
        for (let k = 1; k < L.length; k++) ctx.lineTo(this.X(L[k][0]), this.Y(L[k][1]));
        ctx.closePath();
      }
    }

    draw(opts) {
      opts = opts || {};
      const ctx = this.ctx, app = this.app, model = this.model, res = app.res;
      if (!res) return;
      this.v = this.view();
      const v = this.v;
      ctx.setTransform(this.dpr || 1, 0, 0, this.dpr || 1, 0, 0);
      ctx.fillStyle = COL.bg;
      ctx.fillRect(0, 0, this.w, this.h);
      const X0 = this.X(0), X1 = this.X(v.W), Y0 = this.Y(v.D), Y1 = this.Y(0);

      // drawer
      ctx.save();
      ctx.shadowColor = 'rgba(40,30,10,0.18)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = COL.drawer;
      ctx.fillRect(X0, Y0, X1 - X0, Y1 - Y0);
      ctx.restore();

      // 10 mm grid
      if (!opts.thumb && v.s * 10 >= 6) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(X0, Y0, X1 - X0, Y1 - Y0);
        ctx.clip();
        for (let x = 10; x < v.W; x += 10) {
          ctx.strokeStyle = x % 50 === 0 ? COL.grid2 : COL.grid;
          ctx.beginPath(); ctx.moveTo(this.X(x), Y0); ctx.lineTo(this.X(x), Y1); ctx.stroke();
        }
        for (let y = 10; y < v.D; y += 10) {
          ctx.strokeStyle = y % 50 === 0 ? COL.grid2 : COL.grid;
          ctx.beginPath(); ctx.moveTo(X0, this.Y(y)); ctx.lineTo(X1, this.Y(y)); ctx.stroke();
        }
        ctx.restore();
      }

      const lay = res.layout;
      const sel = app.sel;
      const selLeaf = sel && sel.kind === 'leaf' ? sel.id : null;
      const problems = new Map(res.problems.map(p => [p.leafId, p]));

      // compartments
      for (const lf of lay.leaves) {
        const x = this.X(lf.x), y = this.Y(lf.y + lf.d), w = lf.w * v.s, h = lf.d * v.s;
        if (lf.node.off) {
          ctx.fillStyle = this.hatch(ctx, 'rgba(90,80,60,0.18)');
          ctx.fillRect(x, y, w, h);
        }
        ctx.strokeStyle = COL.cellLine;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        ctx.setLineDash([]);
      }

      // bins
      for (const b of res.bins) {
        const m = b.mesh, t = b.type;
        const isSel = b.leafId === selLeaf;
        ctx.beginPath();
        this.pathLoops(ctx, m.outer);
        ctx.fillStyle = isSel ? darken(t.color, 0.05) : t.color;
        ctx.fill('evenodd');
        ctx.beginPath();
        this.pathLoops(ctx, m.inner);
        ctx.fillStyle = mix(t.color, isSel ? 0.55 : 0.62);
        ctx.fill('evenodd');
        ctx.lineWidth = 1;
        ctx.strokeStyle = darken(t.color, 0.35);
        ctx.beginPath();
        this.pathLoops(ctx, m.outer);
        ctx.stroke();
        if (!t.fits && !opts.thumb) {
          ctx.strokeStyle = COL.zone;
          ctx.setLineDash([5, 3]);
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // problems
      for (const p of res.problems) {
        const r = lay.rects.get(p.leafId);
        if (!r) continue;
        ctx.fillStyle = 'rgba(224,90,71,0.12)';
        ctx.fillRect(this.X(r.x), this.Y(r.y + r.d), r.w * v.s, r.d * v.s);
      }

      // excluded areas
      model.zones.forEach((z, i) => {
        const x = this.X(z.x), y = this.Y(z.y + z.d), w = z.w * v.s, h = z.d * v.s;
        ctx.fillStyle = 'rgba(224,90,71,0.10)';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = this.hatch(ctx, 'rgba(224,90,71,0.55)');
        ctx.fillRect(x, y, w, h);
        const zs = sel && sel.kind === 'zone' && sel.index === i;
        ctx.strokeStyle = COL.zone;
        ctx.lineWidth = zs ? 2 : 1.2;
        ctx.strokeRect(x, y, w, h);
        if (!opts.thumb && w > 60 && h > 22) {
          ctx.fillStyle = '#b8402f';
          ctx.font = '600 11px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          this._labelBg(ctx, `${fmt(z.w)} × ${fmt(z.d)}`, x + w / 2, y + h / 2, 'rgba(255,255,255,0.85)');
        }
      });

      // compartment selection
      if (selLeaf != null) {
        const r = lay.rects.get(selLeaf);
        if (r) {
          ctx.strokeStyle = COL.accent;
          ctx.lineWidth = 2.5;
          ctx.strokeRect(this.X(r.x) + 1, this.Y(r.y + r.d) + 1, r.w * v.s - 2, r.d * v.s - 2);
        }
      }

      // labels
      if (!opts.thumb) this._labels(ctx, lay, res, problems);
      else {
        for (const b of res.bins) {
          const bb = b.mesh.bbox;
          const w = (bb.x1 - bb.x0) * v.s, h = (bb.y1 - bb.y0) * v.s;
          if (w < 14 || h < 14) continue;
          ctx.fillStyle = 'rgba(30,25,15,0.7)';
          ctx.font = `700 ${Math.min(16, Math.max(9, Math.min(w, h) / 3))}px system-ui, sans-serif`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(b.type.letter, this.X((bb.x0 + bb.x1) / 2), this.Y((bb.y0 + bb.y1) / 2));
        }
      }

      // dividers (hover / selection / drag)
      const hl = [];
      if (this.hover && this.hover.kind === 'divider' && !this.drag) hl.push([this.hover.parentId, this.hover.i, 'rgba(255,122,26,0.7)']);
      if (sel && sel.kind === 'divider') hl.push([sel.parentId, sel.i, COL.accent]);
      if (this.drag && this.drag.kind === 'divider') hl.push([this.drag.parentId, this.drag.i, COL.accent]);
      for (const [pid, i, col] of hl) {
        const d = lay.dividers.find(dd => dd.parent.id === pid && dd.i === i);
        if (!d) continue;
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.beginPath();
        if (d.axis === 'x') { ctx.moveTo(this.X(d.pos), this.Y(d.a)); ctx.lineTo(this.X(d.pos), this.Y(d.b)); }
        else { ctx.moveTo(this.X(d.a), this.Y(d.pos)); ctx.lineTo(this.X(d.b), this.Y(d.pos)); }
        ctx.stroke();
        if (this.drag && this.drag.kind === 'divider') this._dividerSizes(ctx, lay, d);
      }

      // drawer outline
      ctx.strokeStyle = COL.drawerEdge;
      ctx.lineWidth = 2;
      ctx.strokeRect(X0, Y0, X1 - X0, Y1 - Y0);

      if (!opts.thumb) {
        // dimensions
        ctx.fillStyle = COL.muted;
        ctx.font = '600 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${fmt(v.W)} mm`, (X0 + X1) / 2, Y0 - 8);
        ctx.save();
        ctx.translate(X0 - 10, (Y0 + Y1) / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${fmt(v.D)} mm`, 0, 0);
        ctx.restore();
        ctx.textBaseline = 'top';
        ctx.font = '700 10px system-ui, sans-serif';
        ctx.fillStyle = COL.drawerEdge;
        ctx.fillText(t('ed.front'), (X0 + X1) / 2, Y1 + 8);
        // resize handles
        const hov = this.hover && this.hover.kind === 'drawer' ? this.hover.which : '';
        const grip = (x, y, w, h, on) => {
          ctx.fillStyle = on ? COL.accent : '#fff';
          ctx.strokeStyle = on ? COL.accent : COL.drawerEdge;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x, y, w, h, 3); else ctx.rect(x, y, w, h);
          ctx.fill(); ctx.stroke();
        };
        grip(X1 - 4, (Y0 + Y1) / 2 - 14, 8, 28, hov.includes('w'));
        grip((X0 + X1) / 2 - 14, Y0 - 4, 28, 8, hov.includes('d'));
      }

      // handles of the selected area
      if (sel && sel.kind === 'zone' && model.zones[sel.index] && !opts.thumb) {
        for (const [, hx, hy] of this.zoneHandles(model.zones[sel.index])) {
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = COL.zone;
          ctx.lineWidth = 1.5;
          ctx.fillRect(hx - 4, hy - 4, 8, 8);
          ctx.strokeRect(hx - 4, hy - 4, 8, 8);
        }
      }

      // previews
      if (this.preview && this.preview.kind === 'split' && !this.drag) {
        const p = this.preview, lf = p.leaf;
        ctx.strokeStyle = COL.accent;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        if (p.axis === 'x') { ctx.moveTo(this.X(p.pos), this.Y(lf.y)); ctx.lineTo(this.X(p.pos), this.Y(lf.y + lf.d)); }
        else { ctx.moveTo(this.X(lf.x), this.Y(p.pos)); ctx.lineTo(this.X(lf.x + lf.w), this.Y(p.pos)); }
        ctx.stroke();
        ctx.setLineDash([]);
        const a = p.axis === 'x' ? p.pos - lf.x : p.pos - lf.y;
        const b = (p.axis === 'x' ? lf.w : lf.d) - a;
        ctx.font = '700 11px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff';
        if (p.axis === 'x') {
          const yy = this.mouse ? this.Y(this.mouse[1]) : this.Y(lf.y + lf.d / 2);
          this._labelBg(ctx, fmt(a), this.X(lf.x + a / 2), yy, COL.accent);
          this._labelBg(ctx, fmt(b), this.X(p.pos + b / 2), yy, COL.accent);
        } else {
          const xx = this.mouse ? this.X(this.mouse[0]) : this.X(lf.x + lf.w / 2);
          this._labelBg(ctx, fmt(a), xx, this.Y(lf.y + a / 2), COL.accent);
          this._labelBg(ctx, fmt(b), xx, this.Y(p.pos + b / 2), COL.accent);
        }
      }
      if (this.drag && this.drag.kind === 'zoneNew' && this.drag.cur) {
        const [ax, ay] = this.drag.start, [bx, by] = this.drag.cur;
        const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
        ctx.fillStyle = 'rgba(224,90,71,0.18)';
        ctx.fillRect(this.X(x0), this.Y(y1), (x1 - x0) * v.s, (y1 - y0) * v.s);
        ctx.strokeStyle = COL.zone;
        ctx.setLineDash([5, 3]);
        ctx.strokeRect(this.X(x0), this.Y(y1), (x1 - x0) * v.s, (y1 - y0) * v.s);
        ctx.setLineDash([]);
        ctx.font = '700 11px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff';
        this._labelBg(ctx, `${fmt(x1 - x0)} × ${fmt(y1 - y0)}`, this.X((x0 + x1) / 2), this.Y((y0 + y1) / 2), COL.zone);
      }
      // alignment guides
      for (const g of this.guides) {
        ctx.strokeStyle = COL.guide;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        if (g.axis === 'x') { ctx.moveTo(this.X(g.pos), 0); ctx.lineTo(this.X(g.pos), this.h); }
        else { ctx.moveTo(0, this.Y(g.pos)); ctx.lineTo(this.w, this.Y(g.pos)); }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    _labelBg(ctx, text, x, y, bg) {
      const w = ctx.measureText(text).width + 10, h = 18;
      const fg = ctx.fillStyle;
      ctx.fillStyle = bg;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, 9); else ctx.rect(x - w / 2, y - h / 2, w, h);
      ctx.fill();
      ctx.fillStyle = bg === COL.accent || bg === COL.zone ? '#fff' : fg;
      ctx.fillText(text, x, y + 0.5);
    }

    _dividerSizes(ctx, lay, d) {
      const P = d.parent;
      const a = lay.rects.get(P.kids[d.i].id), b = lay.rects.get(P.kids[d.i + 1].id);
      if (!a || !b) return;
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const mid = this.mouse ? (d.axis === 'x' ? this.mouse[1] : this.mouse[0]) : (d.a + d.b) / 2;
      if (d.axis === 'x') {
        this._labelBg(ctx, fmt(a.w), this.X(a.x + a.w / 2), this.Y(mid), COL.accent);
        this._labelBg(ctx, fmt(b.w), this.X(b.x + b.w / 2), this.Y(mid), COL.accent);
      } else {
        this._labelBg(ctx, fmt(a.d), this.X(mid), this.Y(a.y + a.d / 2), COL.accent);
        this._labelBg(ctx, fmt(b.d), this.X(mid), this.Y(b.y + b.d / 2), COL.accent);
      }
    }

    _labels(ctx, lay, res, problems) {
      const v = this.v, model = this.model;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const lf of lay.leaves) {
        const w = lf.w * v.s, h = lf.d * v.s;
        if (w < 20 || h < 16) continue;
        const cx = this.X(lf.x + lf.w / 2), cy = this.Y(lf.y + lf.d / 2);
        const bins = res.byLeaf.get(lf.node.id);
        const prob = problems.get(lf.node.id);
        const lines = [];
        if (lf.node.off) lines.push([t('ed.empty'), '600', COL.muted, 11]);
        else if (prob && !bins) lines.push([t(prob.error === 'covered' ? 'ed.covered' : prob.error === 'low' ? 'ed.low' : 'ed.narrow'), '600', '#b8402f', 11]);
        else if (bins) lines.push([bins.map(b => b.type.letter).join('+'), '800', 'rgba(30,25,15,0.78)', Math.min(18, Math.max(11, Math.min(w, h) / 5))]);
        if (w > 58 && h > 34) {
          const bx = G.branchFor(model, lf.node.id, 'x'), by = G.branchFor(model, lf.node.id, 'y');
          const lx = bx && bx.node.lock ? ' 🔒' : '', ly = by && by.node.lock ? ' 🔒' : '';
          lines.push([`${fmt(lf.w)}${lx} × ${fmt(lf.d)}${ly}`, '500', 'rgba(30,25,15,0.65)', 11]);
        }
        if (lf.node.h != null && w > 50 && h > 48) lines.push([t('ed.height', { v: fmt(lf.node.h) }), '500', 'rgba(30,25,15,0.55)', 10]);
        const lh = 15;
        let y = cy - (lines.length - 1) * lh / 2;
        for (const [t, wgt, col, size] of lines) {
          ctx.font = `${wgt} ${size}px system-ui, sans-serif`;
          ctx.fillStyle = col;
          ctx.fillText(t, cx, y);
          y += lh;
        }
      }
    }

    /* Thumbnail for the model list. */
    thumbnail(w, h) {
      const saved = { cv: this.cv, ctx: this.ctx, w: this.w, h: this.h, dpr: this.dpr, zoom: this.zoom, pan: this.pan };
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      this.ctx = c.getContext('2d');
      this.w = w; this.h = h; this.dpr = 1; this.zoom = 1; this.pan = [0, 0];
      const hov = this.hover, prev = this.preview;
      this.hover = null; this.preview = null;
      const sel = this.app.sel;
      this.app.sel = null;
      try { this.draw({ thumb: true }); } finally {
        this.app.sel = sel;
        Object.assign(this, saved);
        this.hover = hov; this.preview = prev;
      }
      return c.toDataURL('image/png');
    }
  }

  G.Editor2D = Editor2D;
})(typeof window !== 'undefined' ? window : globalThis);
