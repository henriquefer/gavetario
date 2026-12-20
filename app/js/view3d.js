/*
 * Gavetário — 3D preview (plain WebGL, no dependencies).
 * Orbit: drag · Pan: right button, Shift+drag or two fingers · Zoom: wheel / pinch.
 */
(function (root) {
  'use strict';
  const G = root.Gav = root.Gav || {};

  const VS = `
attribute vec3 aPos; attribute vec3 aNor;
uniform mat4 uMVP; uniform vec3 uOff;
varying vec3 vNor; varying vec3 vPos;
void main(){ vec3 p = aPos + uOff; vNor = aNor; vPos = p; gl_Position = uMVP * vec4(p, 1.0); }`;
  const FS = `
precision highp float;
varying vec3 vNor; varying vec3 vPos;
uniform vec3 uColor; uniform float uAlpha; uniform vec3 uEye; uniform float uLit;
void main(){
  vec3 n = normalize(vNor);
  vec3 V = normalize(uEye - vPos);
  if (dot(n, V) < 0.0) n = -n;
  vec3 L1 = normalize(vec3(0.35, -0.55, 0.85));
  vec3 L2 = normalize(vec3(-0.6, 0.5, 0.35));
  float d = max(dot(n, L1), 0.0) * 0.62 + max(dot(n, L2), 0.0) * 0.22 + 0.34;
  float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.10;
  vec3 c = mix(uColor, uColor * d + rim, uLit);
  gl_FragColor = vec4(c, uAlpha);
}`;

  function hex(c) {
    const n = parseInt(c.slice(1), 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  }

  /* ---------- 4×4 matrices (column-major) ---------- */
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function lookAt(e, c, up) {
    let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
  }
  function mul(a, b) {
    const o = new Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
      o[i * 4 + j] = s;
    }
    return o;
  }

  /* Per-triangle normals, interleaved with positions: [x,y,z,nx,ny,nz]... */
  function interleave(pos) {
    const n = pos.length / 3, out = new Float32Array(n * 6);
    for (let t = 0; t < pos.length; t += 9) {
      const ax = pos[t], ay = pos[t + 1], az = pos[t + 2];
      const ux = pos[t + 3] - ax, uy = pos[t + 4] - ay, uz = pos[t + 5] - az;
      const vx = pos[t + 6] - ax, vy = pos[t + 7] - ay, vz = pos[t + 8] - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      for (let k = 0; k < 3; k++) {
        const o = (t / 3 + k) * 6;
        out[o] = pos[t + k * 3]; out[o + 1] = pos[t + k * 3 + 1]; out[o + 2] = pos[t + k * 3 + 2];
        out[o + 3] = nx; out[o + 4] = ny; out[o + 5] = nz;
      }
    }
    return out;
  }

  function boxTris(x0, y0, z0, x1, y1, z1, faces) {
    const p = [];
    const q = (a, b, c, d) => { p.push(...a, ...b, ...c, ...a, ...c, ...d); };
    const f = faces || 'xXyYzZ';
    if (f.includes('z')) q([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
    if (f.includes('Z')) q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    if (f.includes('y')) q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    if (f.includes('Y')) q([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
    if (f.includes('x')) q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (f.includes('X')) q([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
    return new Float32Array(p);
  }

  class View3D {
    constructor(canvas, opts) {
      this.cv = canvas;
      this.opts = opts || {};
      const gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: false });
      this.gl = gl;
      if (!gl) { this.failed = true; return; }
      this.prog = this._program(VS, FS);
      this.loc = {
        aPos: gl.getAttribLocation(this.prog, 'aPos'),
        aNor: gl.getAttribLocation(this.prog, 'aNor'),
        uMVP: gl.getUniformLocation(this.prog, 'uMVP'),
        uOff: gl.getUniformLocation(this.prog, 'uOff'),
        uColor: gl.getUniformLocation(this.prog, 'uColor'),
        uAlpha: gl.getUniformLocation(this.prog, 'uAlpha'),
        uEye: gl.getUniformLocation(this.prog, 'uEye'),
        uLit: gl.getUniformLocation(this.prog, 'uLit')
      };
      this.buffers = new Map(); // mesh -> {buf, count}
      this.items = [];
      this.static = [];
      this.cam = { yaw: -1.05, pitch: 0.72, dist: 800, target: [150, 200, 30] };
      this.drawerKey = '';
      this.explode = 0;
      this._events();
      this._raf = 0;
    }

    _program(vs, fs) {
      const gl = this.gl;
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    }

    _buffer(key, makeData) {
      let b = this.buffers.get(key);
      if (!b) {
        const gl = this.gl, data = makeData();
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        b = { buf, count: data.length / 6, used: true };
        this.buffers.set(key, b);
      }
      b.used = true;
      return b;
    }

    resize(w, h) {
      if (this.failed) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.cv.width = Math.max(1, Math.round(w * dpr));
      this.cv.height = Math.max(1, Math.round(h * dpr));
      this.cv.style.width = w + 'px';
      this.cv.style.height = h + 'px';
      if (!this.userMoved && this.model) this.fit(this.model);
      this.requestRender();
    }

    fit(model) {
      model = model || this.model;
      if (!model) return;
      const W = model.drawer.w, D = model.drawer.d, H = model.drawer.h;
      const aspect = this.cv.width / Math.max(1, this.cv.height) || 1;
      const r = 0.5 * Math.hypot(W, D, H);
      this.userMoved = false;
      this.cam.target = [W / 2, D / 2, H * 0.3];
      this.cam.dist = r / Math.tan(0.3) / Math.min(1, aspect) * 1.05;
      this.cam.yaw = -1.05;
      this.cam.pitch = 0.72;
      this.requestRender();
    }

    /* scene: {model, bins, selectedLeaf} */
    setScene(model, res, selectedLeaf) {
      if (this.failed) return;
      this.model = model;
      const key = [model.drawer.w, model.drawer.d, model.drawer.h].join('x');
      if (key !== this.drawerKey) {
        if (!this.drawerKey) this.fit(model);
        else {
          const W = model.drawer.w, D = model.drawer.d;
          this.cam.target = [W / 2, D / 2, model.drawer.h * 0.3];
        }
        this.drawerKey = key;
      }
      for (const b of this.buffers.values()) b.used = false;
      const W = model.drawer.w, D = model.drawer.d, H = model.drawer.h, T = 12;
      this.static = [
        { b: this._buffer('floor' + key, () => interleave(boxTris(-T, -T, -T, W + T, D + T, 0, 'Z'))), color: hex('#e9e4da'), alpha: 1 },
        { b: this._buffer('base' + key, () => interleave(boxTris(-T, -T, -T - 3, W + T, D + T, -T, 'zxXyY'))), color: hex('#cfc6b6'), alpha: 1 }
      ];
      this.walls = [
        { b: this._buffer('wl' + key, () => interleave(boxTris(-T, -T, -T, 0, D + T, H, 'xXyYZ'))), color: hex('#d8cfbf'), alpha: 0.35 },
        { b: this._buffer('wr' + key, () => interleave(boxTris(W, -T, -T, W + T, D + T, H, 'xXyYZ'))), color: hex('#d8cfbf'), alpha: 0.35 },
        { b: this._buffer('wb' + key, () => interleave(boxTris(0, D, -T, W, D + T, H, 'yYZ'))), color: hex('#d8cfbf'), alpha: 0.35 },
        { b: this._buffer('wf' + key, () => interleave(boxTris(0, -T, -T, W, 0, H * 0.6, 'yYZ'))), color: hex('#d8cfbf'), alpha: 0.22 }
      ];
      this.zones = model.zones.map((z, i) => ({
        b: this._buffer('z' + [z.x, z.y, z.w, z.d, H].join(','), () => interleave(boxTris(z.x, z.y, 0, z.x + z.w, z.y + z.d, H))),
        color: hex('#e05a47'), alpha: 0.28, index: i
      }));
      this.items = res.bins.map(bin => ({
        b: this._buffer(bin.mesh, () => interleave(bin.mesh.pos)),
        color: hex(bin.leafId === selectedLeaf ? '#ff7a1a' : bin.type.color),
        alpha: 1, bin
      }));
      for (const [k, b] of this.buffers) {
        if (!b.used) { this.gl.deleteBuffer(b.buf); this.buffers.delete(k); }
      }
      this.requestRender();
    }

    requestRender() {
      if (this.failed || this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
    }

    _eye() {
      const c = this.cam, cp = Math.cos(c.pitch);
      return [c.target[0] + c.dist * cp * Math.cos(c.yaw), c.target[1] + c.dist * cp * Math.sin(c.yaw),
        c.target[2] + c.dist * Math.sin(c.pitch)];
    }

    render() {
      const gl = this.gl;
      if (!gl) return;
      gl.viewport(0, 0, this.cv.width, this.cv.height);
      gl.clearColor(0.965, 0.957, 0.94, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(this.prog);
      const eye = this._eye();
      const aspect = this.cv.width / this.cv.height;
      const proj = perspective(0.6, aspect, this.cam.dist / 50, this.cam.dist * 20);
      const view = lookAt(eye, this.cam.target, [0, 0, 1]);
      gl.uniformMatrix4fv(this.loc.uMVP, false, new Float32Array(mul(proj, view)));
      gl.uniform3fv(this.loc.uEye, eye);
      gl.uniform1f(this.loc.uLit, 1);
      const draw = (it, off) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, it.b.buf);
        gl.enableVertexAttribArray(this.loc.aPos);
        gl.enableVertexAttribArray(this.loc.aNor);
        gl.vertexAttribPointer(this.loc.aPos, 3, gl.FLOAT, false, 24, 0);
        gl.vertexAttribPointer(this.loc.aNor, 3, gl.FLOAT, false, 24, 12);
        gl.uniform3fv(this.loc.uOff, off || [0, 0, 0]);
        gl.uniform3fv(this.loc.uColor, it.color);
        gl.uniform1f(this.loc.uAlpha, it.alpha);
        gl.drawArrays(gl.TRIANGLES, 0, it.b.count);
      };
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      for (const it of this.static) draw(it);
      const ex = this.explode;
      for (const it of this.items) {
        let off = null;
        if (ex > 0) {
          const bb = it.bin.mesh.bbox;
          off = [0, 0, ex * (((bb.x0 + bb.y0) / 40) % 3 + 1) * 6];
        }
        draw(it, off);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const it of this.zones || []) draw(it);
      if (this.showWalls !== false) for (const it of this.walls || []) draw(it);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    /* Ray from a pixel → nearest bin (bounding-box test). */
    pick(px, py) {
      const rect = this.cv.getBoundingClientRect();
      const nx = ((px - rect.left) / rect.width) * 2 - 1;
      const ny = 1 - ((py - rect.top) / rect.height) * 2;
      const eye = this._eye(), t = this.cam.target;
      let fx = t[0] - eye[0], fy = t[1] - eye[1], fz = t[2] - eye[2];
      let l = Math.hypot(fx, fy, fz); fx /= l; fy /= l; fz /= l;
      let rx = fy * 1 - fz * 0, ry = fz * 0 - fx * 1, rz = 0;
      l = Math.hypot(rx, ry, rz); rx /= l; ry /= l;
      const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
      const th = Math.tan(0.3), aspect = rect.width / rect.height;
      let dx = fx + rx * nx * th * aspect + ux * ny * th;
      let dy = fy + ry * nx * th * aspect + uy * ny * th;
      let dz = fz + rz * nx * th * aspect + uz * ny * th;
      l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      let best = null, bestT = Infinity;
      for (const it of this.items) {
        const b = it.bin.mesh.bbox;
        let t0 = -Infinity, t1 = Infinity;
        const slab = (o, d, a, c) => {
          if (Math.abs(d) < 1e-9) return o >= a && o <= c;
          let ta = (a - o) / d, tb = (c - o) / d;
          if (ta > tb) { const s = ta; ta = tb; tb = s; }
          t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
          return t0 <= t1;
        };
        if (slab(eye[0], dx, b.x0, b.x1) && slab(eye[1], dy, b.y0, b.y1) && slab(eye[2], dz, 0, b.z1) && t0 > 0 && t0 < bestT) {
          bestT = t0; best = it.bin;
        }
      }
      return best;
    }

    _events() {
      const cv = this.cv;
      const pts = new Map();
      let mode = null, last = null, moved = 0, pinch = null;
      cv.addEventListener('contextmenu', e => e.preventDefault());
      cv.addEventListener('pointerdown', e => {
        cv.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, [e.clientX, e.clientY]);
        moved = 0;
        if (pts.size === 2) {
          const [a, b] = Array.from(pts.values());
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
          mode = 'pinch';
        } else {
          mode = (e.button === 2 || e.button === 1 || e.shiftKey) ? 'pan' : 'orbit';
        }
        last = [e.clientX, e.clientY];
      });
      cv.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, [e.clientX, e.clientY]);
        if (mode === 'pinch' && pts.size === 2) {
          const [a, b] = Array.from(pts.values());
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          this.cam.dist *= pinch.d / Math.max(d, 1);
          this._pan(c[0] - pinch.c[0], c[1] - pinch.c[1]);
          pinch = { d, c };
          moved += 10;
          this.requestRender();
          return;
        }
        const dx = e.clientX - last[0], dy = e.clientY - last[1];
        last = [e.clientX, e.clientY];
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 4) this.userMoved = true;
        if (mode === 'orbit') {
          this.cam.yaw -= dx * 0.008;
          this.cam.pitch = Math.max(-1.45, Math.min(1.55, this.cam.pitch + dy * 0.008));
        } else if (mode === 'pan') this._pan(dx, dy);
        this.requestRender();
      });
      const up = e => {
        if (!pts.has(e.pointerId)) return;
        pts.delete(e.pointerId);
        if (pts.size === 0) {
          if (moved < 5 && mode === 'orbit' && this.opts.onPick) this.opts.onPick(this.pick(e.clientX, e.clientY));
          mode = null;
        } else if (pts.size === 1) { mode = 'orbit'; last = Array.from(pts.values())[0]; }
      };
      cv.addEventListener('pointerup', up);
      cv.addEventListener('pointercancel', up);
      cv.addEventListener('wheel', e => {
        e.preventDefault();
        this.cam.dist *= Math.exp(e.deltaY * 0.0012);
        this.cam.dist = Math.max(30, Math.min(20000, this.cam.dist));
        this.userMoved = true;
        this.requestRender();
      }, { passive: false });
      cv.addEventListener('dblclick', () => { if (this.opts.onReset) this.opts.onReset(); });
    }

    _pan(dx, dy) {
      const c = this.cam;
      const s = c.dist * 0.0016;
      // camera "right" and "up" vectors
      const rx = -Math.sin(c.yaw), ry = Math.cos(c.yaw);
      const sp = Math.sin(c.pitch);
      c.target[0] -= dx * s * rx;
      c.target[1] -= dx * s * ry;
      const ux = -Math.cos(c.yaw) * sp, uy = -Math.sin(c.yaw) * sp, uz = Math.cos(c.pitch);
      c.target[0] += dy * s * ux;
      c.target[1] += dy * s * uy;
      c.target[2] += dy * s * uz;
    }
  }

  G.View3D = View3D;
})(typeof window !== 'undefined' ? window : globalThis);
