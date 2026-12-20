/*
 * Gavetário — bin geometry.
 *
 * Each compartment yields a rectilinear footprint (rectangle minus excluded areas),
 * stored on a non-uniform grid. The cavity comes from an exact erosion of that grid
 * (uniform wall thickness, also for L shapes and shapes with holes). The outlines are
 * then rounded and turned into a closed (watertight) mesh: bottom, outer walls, top rim,
 * inner walls, the floor-to-wall fillet and the cavity floor.
 */
(function (root) {
  'use strict';
  const G = root.Gav = root.Gav || {};
  const E = 1e-4;

  function uniq(arr) {
    arr.sort((a, b) => a - b);
    const out = [];
    for (const v of arr) if (!out.length || v - out[out.length - 1] > 1e-3) out.push(v);
    return out;
  }

  function makeGrid(xs, ys) {
    const nx = Math.max(0, xs.length - 1), ny = Math.max(0, ys.length - 1);
    return { xs, ys, nx, ny, fill: new Uint8Array(nx * ny) };
  }

  function gridEmpty(g) {
    for (let k = 0; k < g.fill.length; k++) if (g.fill[k]) return false;
    return true;
  }

  /* Footprint: rectangle r minus the rectangles in holes. */
  function footprint(r, holes) {
    const xs = [r.x0, r.x1], ys = [r.y0, r.y1], hs = [];
    for (const h of holes) {
      const snap = (v, a, b) => (Math.abs(v - a) < 0.05 ? a : Math.abs(v - b) < 0.05 ? b : v);
      const x0 = snap(Math.max(h.x0, r.x0), r.x0, r.x1), x1 = snap(Math.min(h.x1, r.x1), r.x0, r.x1);
      const y0 = snap(Math.max(h.y0, r.y0), r.y0, r.y1), y1 = snap(Math.min(h.y1, r.y1), r.y0, r.y1);
      if (x1 - x0 <= 0.05 || y1 - y0 <= 0.05) continue;
      hs.push({ x0, y0, x1, y1 });
      xs.push(x0, x1); ys.push(y0, y1);
    }
    const g = makeGrid(uniq(xs), uniq(ys));
    for (let j = 0; j < g.ny; j++) {
      const cy = (g.ys[j] + g.ys[j + 1]) / 2;
      for (let i = 0; i < g.nx; i++) {
        const cx = (g.xs[i] + g.xs[i + 1]) / 2;
        let inside = true;
        for (const h of hs) {
          if (cx > h.x0 && cx < h.x1 && cy > h.y0 && cy < h.y1) { inside = false; break; }
        }
        g.fill[i + j * g.nx] = inside ? 1 : 0;
      }
    }
    return g;
  }

  /* Connected components (4-neighbourhood), each as its own grid. */
  function components(g) {
    const lab = new Int32Array(g.nx * g.ny).fill(-1);
    const comps = [];
    for (let s = 0; s < g.fill.length; s++) {
      if (!g.fill[s] || lab[s] >= 0) continue;
      const id = comps.length;
      const cells = [s];
      lab[s] = id;
      for (let q = 0; q < cells.length; q++) {
        const c = cells[q], i = c % g.nx, j = (c / g.nx) | 0;
        const nb = [];
        if (i > 0) nb.push(c - 1);
        if (i < g.nx - 1) nb.push(c + 1);
        if (j > 0) nb.push(c - g.nx);
        if (j < g.ny - 1) nb.push(c + g.nx);
        for (const n of nb) if (g.fill[n] && lab[n] < 0) { lab[n] = id; cells.push(n); }
      }
      const cg = makeGrid(g.xs.slice(), g.ys.slice());
      for (const c of cells) cg.fill[c] = 1;
      comps.push(cg);
    }
    return comps;
  }

  function lastLE(arr, v) { // largest index i with arr[i] <= v
    let lo = 0, hi = arr.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (arr[mid] <= v) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /* Exact erosion by a square of half-side e. */
  function erode(g, e) {
    if (e <= E) return g;
    const X0 = g.xs[0], X1 = g.xs[g.nx], Y0 = g.ys[0], Y1 = g.ys[g.ny];
    const cand = (arr, a0, a1) => {
      const out = [];
      for (const v of arr) for (const w of [v - e, v, v + e]) if (w >= a0 + e - E && w <= a1 - e + E) out.push(w);
      return uniq(out);
    };
    const xs = cand(g.xs, X0, X1), ys = cand(g.ys, Y0, Y1);
    const ng = makeGrid(xs, ys);
    if (ng.nx < 1 || ng.ny < 1) return ng;
    for (let j = 0; j < ng.ny; j++) {
      const cy = (ys[j] + ys[j + 1]) / 2;
      const ya = cy - e, yb = cy + e;
      if (ya < Y0 - E || yb > Y1 + E) continue;
      const j0 = Math.min(lastLE(g.ys, ya), g.ny - 1);
      const j1 = Math.min(lastLE(g.ys, yb - E), g.ny - 1);
      for (let i = 0; i < ng.nx; i++) {
        const cx = (xs[i] + xs[i + 1]) / 2;
        const xa = cx - e, xb = cx + e;
        if (xa < X0 - E || xb > X1 + E) continue;
        const i0 = Math.min(lastLE(g.xs, xa), g.nx - 1);
        const i1 = Math.min(lastLE(g.xs, xb - E), g.nx - 1);
        let ok = true;
        for (let jj = j0; jj <= j1 && ok; jj++) {
          for (let ii = i0; ii <= i1; ii++) if (!g.fill[ii + jj * g.nx]) { ok = false; break; }
        }
        if (ok) ng.fill[i + j * ng.nx] = 1;
      }
    }
    return ng;
  }

  function polyArea(L) {
    let a = 0;
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) a += (L[j][0] - L[i][0]) * (L[i][1] + L[j][1]);
    return a / 2; // > 0 = counter-clockwise
  }

  /* Grid outlines. Interior always on the left: outer loops counter-clockwise, holes clockwise. */
  function gridLoops(g) {
    const { xs, ys, nx, ny, fill } = g;
    const F = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && fill[i + j * nx] === 1;
    const W = nx + 1;
    const out = new Map();
    const edges = [];
    const add = (i0, j0, i1, j1, dir) => {
      const e = { a: i0 + j0 * W, b: i1 + j1 * W, dir, used: false };
      edges.push(e);
      if (!out.has(e.a)) out.set(e.a, []);
      out.get(e.a).push(e);
    };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!F(i, j)) continue;
      if (!F(i, j - 1)) add(i, j, i + 1, j, 0);
      if (!F(i + 1, j)) add(i + 1, j, i + 1, j + 1, 1);
      if (!F(i, j + 1)) add(i + 1, j + 1, i, j + 1, 2);
      if (!F(i - 1, j)) add(i, j + 1, i, j, 3);
    }
    const loops = [];
    for (const e0 of edges) {
      if (e0.used) continue;
      const vs = [], ds = [];
      let e = e0, guard = 0;
      while (guard++ < 100000) {
        e.used = true;
        vs.push(e.a); ds.push(e.dir);
        const cand = out.get(e.b) || [];
        let next = null;
        for (const want of [(e.dir + 1) % 4, e.dir, (e.dir + 3) % 4]) {
          next = cand.find(x => x.dir === want && (!x.used || x === e0));
          if (next) break;
        }
        if (!next || next === e0) break;
        e = next;
      }
      const pts = [];
      for (let k = 0; k < vs.length; k++) {
        if (ds[k] !== ds[(k + ds.length - 1) % ds.length]) {
          const key = vs[k];
          pts.push([xs[key % W], ys[(key / W) | 0]]);
        }
      }
      if (pts.length >= 4) loops.push(canonLoop(pts));
    }
    return loops;
  }

  /* Rotates the loop so it starts at the vertex with the smallest (y, x). */
  function canonLoop(L) {
    let best = 0;
    for (let k = 1; k < L.length; k++) {
      if (L[k][1] < L[best][1] - E || (Math.abs(L[k][1] - L[best][1]) <= E && L[k][0] < L[best][0])) best = k;
    }
    return L.slice(best).concat(L.slice(0, best));
  }

  /* Canonical order: outer loops (by start), then holes (by start). */
  function canonLoops(loops) {
    const key = L => [L[0][1], L[0][0]];
    const cmp = (a, b) => { const ka = key(a), kb = key(b); return (ka[0] - kb[0]) || (ka[1] - kb[1]); };
    const c = loops.filter(L => polyArea(L) > 0).sort(cmp);
    const h = loops.filter(L => polyArea(L) <= 0).sort(cmp);
    return c.concat(h);
  }

  function turns(L) {
    const n = L.length, t = [];
    for (let k = 0; k < n; k++) {
      const p = L[k], a = L[(k + n - 1) % n], b = L[(k + 1) % n];
      const cr = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
      t.push(cr > 0 ? 1 : 0);
    }
    return t.join('');
  }

  function sameTopology(A, B) {
    if (A.length !== B.length) return false;
    for (let k = 0; k < A.length; k++) {
      if (A[k].length !== B[k].length) return false;
      if ((polyArea(A[k]) > 0) !== (polyArea(B[k]) > 0)) return false;
      if (turns(A[k]) !== turns(B[k])) return false;
    }
    return true;
  }

  /* Rounds the corners of a rectilinear loop. segs = segments per 90° arc. */
  function roundLoop(L, rCvx, rCcv, segCvx, segCcv) {
    const n = L.length, out = [];
    for (let k = 0; k < n; k++) {
      const p = L[k], pp = L[(k + n - 1) % n], pn = L[(k + 1) % n];
      const ax = p[0] - pp[0], ay = p[1] - pp[1], la = Math.hypot(ax, ay);
      const bx = pn[0] - p[0], by = pn[1] - p[1], lb = Math.hypot(bx, by);
      const ux = ax / la, uy = ay / la, vx = bx / lb, vy = by / lb;
      const convex = ux * vy - uy * vx > 0;
      const want = convex ? rCvx : rCcv;
      const segs = convex ? segCvx : segCcv;
      if (!(want > 1e-3) || segs < 1) { out.push([p[0], p[1]]); continue; }
      const r = Math.min(want, 0.45 * la, 0.45 * lb);
      const sx = p[0] - ux * r, sy = p[1] - uy * r;
      const ex = p[0] + vx * r, ey = p[1] + vy * r;
      const cx = sx + vx * r, cy = sy + vy * r;
      for (let s = 0; s <= segs; s++) {
        const th = (s / segs) * Math.PI / 2, c = Math.cos(th), si = Math.sin(th);
        out.push([cx + (sx - cx) * c + (ex - cx) * si, cy + (sy - cy) * c + (ey - cy) * si]);
      }
    }
    return out;
  }

  function pointInPoly(pt, L) {
    let inside = false;
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
      const xi = L[i][0], yi = L[i][1], xj = L[j][0], yj = L[j][1];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /* Triangulates a set of loops (counter-clockwise outer loops + clockwise holes). */
  function triangulate(loops) {
    const contours = [], holes = [];
    for (const L of loops) {
      const a = polyArea(L);
      if (a > 0) contours.push({ L, a }); else if (a < 0) holes.push(L);
    }
    contours.sort((p, q) => p.a - q.a);
    const groups = contours.map(c => ({ c: c.L, holes: [] }));
    for (const h of holes) {
      const g = groups.find(gr => pointInPoly(h[0], gr.c));
      if (g) g.holes.push(h);
    }
    const tris = [];
    for (const g of groups) {
      const flat = [], all = [], hi = [];
      for (const p of g.c) { flat.push(p[0], p[1]); all.push(p); }
      for (const h of g.holes) { hi.push(all.length); for (const p of h) { flat.push(p[0], p[1]); all.push(p); } }
      const idx = G.earcut(flat, hi);
      const gt = [];
      for (let k = 0; k < idx.length; k += 3) gt.push([all[idx[k]], all[idx[k + 1]], all[idx[k + 2]]]);
      repairDropped(gt, all);
      const same = (p, q) => p[0] === q[0] && p[1] === q[1];
      for (const t of gt) {
        // triangles with repeated vertices (earcut bridges) add nothing to the mesh
        if (!same(t[0], t[1]) && !same(t[1], t[2]) && !same(t[0], t[2])) tris.push(t);
      }
    }
    return tris;
  }

  /* Earcut drops collinear vertices; to keep the mesh watertight, put them back by
     splitting the triangle whose edge runs through them (removes T-junctions). */
  function repairDropped(tris, pts) {
    for (const p of pts) {
      for (let ti = 0; ti < tris.length; ti++) {
        const t = tris[ti];
        for (let k = 0; k < 3; k++) {
          const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];
          if (a === p || b === p) continue;
          const ex = b[0] - a[0], ey = b[1] - a[1], px = p[0] - a[0], py = p[1] - a[1];
          const l2 = ex * ex + ey * ey;
          const dot = ex * px + ey * py;
          if (dot <= 1e-12 || dot >= l2 - 1e-12) continue;
          const cr = ex * py - ey * px;
          if (Math.abs(cr) <= 1e-9 * Math.max(l2, 1)) {
            tris.splice(ti, 1, [a, p, c], [p, b, c]);
            ti--; // re-check the new triangles
            break;
          }
        }
      }
    }
  }

  /* ---------- Mesh ---------- */

  function buildBin(fp, H, P) {
    const t = P.t, floorT = P.floorT;
    const rawOuter = gridLoops(fp);
    if (!rawOuter.length) return { error: 'empty' };
    const segR = Math.max(2, Math.min(10, Math.ceil(P.R * 1.6)));
    const outer = rawOuter.map(L => roundLoop(L, P.R, 0, segR, 0));

    // Cavity (with the floor fillet, if it fits)
    const maxF = Math.max(0, Math.min(P.F, H - floorT - 1));
    const cands = maxF > 0.2 ? [maxF, maxF / 2, 0] : [0];
    let rings = null, Fused = 0;
    for (const Fc of cands) {
      const steps = Fc > 0 ? 5 : 0;
      const rs = [];
      let ok = true;
      for (let k = 0; k <= steps; k++) {
        const phi = steps ? (k / steps) * Math.PI / 2 : 0;
        const delta = Fc * (1 - Math.cos(phi));
        const z = floorT + Fc * (1 - Math.sin(phi));
        const g = erode(fp, t + delta);
        if (g.nx < 1 || g.ny < 1 || gridEmpty(g)) { ok = false; break; }
        const raw = canonLoops(gridLoops(g));
        if (rs.length && !sameTopology(raw, rs[0].raw)) { ok = false; break; }
        rs.push({ raw, z, delta });
      }
      if (ok && rs.length) { rings = rs; Fused = Fc; break; }
    }
    if (!rings) return { error: 'narrow', outer };

    const fixed = Fused > 0;
    const segC = Math.max(2, Math.min(10, Math.ceil((t + Fused) * 1.6)));
    const segV = fixed ? Math.max(2, segR) : segR;
    for (const r of rings) {
      const rCvx = fixed ? Math.max(P.R - t - r.delta, 0.3) : Math.max(P.R - t, 0);
      const rCcv = t + r.delta;
      r.loops = r.raw.map(L => roundLoop(L, rCvx, rCcv, segV, segC));
    }

    const pos = [];
    const push = (a, b, c) => { pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    const hface = (tris, z, up) => {
      for (const [a, b, c] of tris) {
        const s = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const A = [a[0], a[1], z], B = [b[0], b[1], z], C = [c[0], c[1], z];
        if ((s > 0) === up) push(A, B, C); else push(A, C, B);
      }
    };
    const wall = (L, z0, z1, outward) => {
      const n = L.length;
      for (let k = 0; k < n; k++) {
        const p = L[k], q = L[(k + 1) % n];
        const a = [p[0], p[1], z0], b = [q[0], q[1], z0], c = [q[0], q[1], z1], d = [p[0], p[1], z1];
        if (outward) { push(a, b, c); push(a, c, d); } else { push(a, c, b); push(a, d, c); }
      }
    };
    const strip = (low, zl, high, zh) => {
      const n = low.length;
      for (let k = 0; k < n; k++) {
        const a = [low[k][0], low[k][1], zl], b = [low[(k + 1) % n][0], low[(k + 1) % n][1], zl];
        const c = [high[(k + 1) % n][0], high[(k + 1) % n][1], zh], d = [high[k][0], high[k][1], zh];
        push(a, c, b); push(a, d, c);
      }
    };
    const reversed = L => [L[0]].concat(L.slice(1).reverse());

    hface(triangulate(outer), 0, false);
    for (const L of outer) wall(L, 0, H, true);
    const top = rings[0];
    hface(triangulate(outer.concat(top.loops.map(reversed))), H, true);
    for (const L of top.loops) wall(L, top.z, H, false);
    for (let k = 0; k + 1 < rings.length; k++) {
      const hi = rings[k], lo = rings[k + 1];
      for (let m = 0; m < hi.loops.length; m++) strip(lo.loops[m], lo.z, hi.loops[m], hi.z);
    }
    const last = rings[rings.length - 1];
    hface(triangulate(last.loops), floorT, true);

    const arr = new Float32Array(pos);
    let vol = 0;
    for (let k = 0; k < arr.length; k += 9) {
      const ax = arr[k], ay = arr[k + 1], az = arr[k + 2];
      const bx = arr[k + 3], by = arr[k + 4], bz = arr[k + 5];
      const cx = arr[k + 6], cy = arr[k + 7], cz = arr[k + 8];
      vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    vol /= 6;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const L of outer) for (const p of L) {
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
    }
    let ix0 = Infinity, iy0 = Infinity, ix1 = -Infinity, iy1 = -Infinity;
    for (const L of top.loops) for (const p of L) {
      if (p[0] < ix0) ix0 = p[0]; if (p[0] > ix1) ix1 = p[0];
      if (p[1] < iy0) iy0 = p[1]; if (p[1] > iy1) iy1 = p[1];
    }
    return {
      pos: arr, outer, inner: top.loops, rawOuter, H, vol, fillet: Fused,
      bbox: { x0, y0, x1, y1, z0: 0, z1: H },
      ibox: { x0: ix0, y0: iy0, x1: ix1, y1: iy1 },
      rect: rawOuter.length === 1 && rawOuter[0].length === 4
    };
  }

  /* Signature independent of position and 90° rotations (to group identical bins). */
  function signature(rawLoops, H) {
    const rnd = v => Math.round(v * 100) / 100;
    let L = rawLoops.map(l => l.map(p => [p[0], p[1]]));
    const variants = [];
    for (let r = 0; r < 4; r++) {
      let mx = Infinity, my = Infinity;
      for (const l of L) for (const p of l) { if (p[0] < mx) mx = p[0]; if (p[1] < my) my = p[1]; }
      const s = L.map(l => canonLoop(l.map(p => [rnd(p[0] - mx), rnd(p[1] - my)])).map(p => p.join(',')).join(' '))
        .sort().join('|');
      variants.push(s);
      L = L.map(l => l.map(p => [-p[1], p[0]]));
    }
    variants.sort();
    return variants[0] + '#' + rnd(H);
  }

  function derive(params) {
    return {
      gap: params.gap, wallGap: params.wallGap, topGap: params.topGap,
      t: params.walls * params.lineW,
      floorT: params.bottomLayers * params.layerH,
      R: params.radius, F: params.fillet
    };
  }

  const TYPE_COLORS = ['#7cc4e8', '#f6bd4f', '#8fc97a', '#f2a07b', '#c3a6dd', '#7fd1c7',
    '#f5a3c4', '#a9c7f5', '#e3cd6b', '#b9dd8c', '#f7c59a', '#9ad7a8', '#d6b38f', '#a3b8d6'];

  function typeLetter(i) {
    let s = '';
    i++;
    while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = ((i - 1) / 26) | 0; }
    return s;
  }

  /* Computes every bin of the model. cache: Map shared between calls. */
  function computeBins(model, cache) {
    const P = derive(model.params);
    const W = model.drawer.w, D = model.drawer.d;
    const lay = G.layout(model);
    const zr = model.zones.map(z => ({
      x0: z.x - P.wallGap, y0: z.y - P.wallGap, x1: z.x + z.w + P.wallGap, y1: z.y + z.d + P.wallGap
    }));
    // The layout already subtracts (wall gap − half gap); each cell shrinks by gap/2 on
    // every side, so cells of the same size give identical bins.
    const g2 = P.gap / 2;
    const bins = [], problems = [];
    const pkey = JSON.stringify(P);
    for (const lf of lay.leaves) {
      if (lf.node.off) continue;
      const r = { x0: lf.x + g2, y0: lf.y + g2, x1: lf.x + lf.w - g2, y1: lf.y + lf.d - g2 };
      const H = lf.node.h != null ? lf.node.h : model.drawer.h - P.topGap;
      if (r.x1 - r.x0 < 2 * P.t + 1 || r.y1 - r.y0 < 2 * P.t + 1 || H < P.floorT + 1) {
        problems.push({ leafId: lf.node.id, error: H < P.floorT + 1 ? 'low' : 'narrow' });
        continue;
      }
      const hz = zr.filter(z => z.x1 > r.x0 && z.x0 < r.x1 && z.y1 > r.y0 && z.y0 < r.y1);
      const rk = v => Math.round(v * 1000) / 1000;
      const key = [r.x0, r.y0, r.x1, r.y1].map(rk).join(',') + '|' +
        hz.map(z => [z.x0, z.y0, z.x1, z.y1].map(rk).join(',')).join(';') + '|' + rk(H) + '|' + pkey;
      let pieces = cache.get(key);
      if (!pieces) {
        const fp = footprint(r, hz);
        pieces = components(fp).map(c => {
          const m = buildBin(c, H, P);
          if (!m.error) m.sig = signature(m.rawOuter, H);
          return m;
        });
        cache.set(key, pieces);
        if (cache.size > 800) cache.delete(cache.keys().next().value);
      }
      if (!pieces.length) { problems.push({ leafId: lf.node.id, error: 'covered' }); continue; }
      pieces.forEach((m, idx) => {
        if (m.error) problems.push({ leafId: lf.node.id, error: m.error, outer: m.outer });
        else bins.push({ leafId: lf.node.id, piece: idx, mesh: m, H, cell: lf });
      });
    }
    // Group into types
    const types = new Map();
    for (const b of bins) {
      let t = types.get(b.mesh.sig);
      if (!t) { t = { sig: b.mesh.sig, bins: [], mesh: b.mesh }; types.set(b.mesh.sig, t); }
      t.bins.push(b);
    }
    const list = Array.from(types.values());
    list.sort((a, b) => (b.bins.length - a.bins.length) ||
      ((b.mesh.bbox.x1 - b.mesh.bbox.x0) * (b.mesh.bbox.y1 - b.mesh.bbox.y0) -
       (a.mesh.bbox.x1 - a.mesh.bbox.x0) * (a.mesh.bbox.y1 - a.mesh.bbox.y0)));
    const bedX = model.params.bedX, bedY = model.params.bedY;
    list.forEach((t, i) => {
      t.letter = typeLetter(i);
      t.color = TYPE_COLORS[i % TYPE_COLORS.length];
      const bw = t.mesh.bbox.x1 - t.mesh.bbox.x0, bd = t.mesh.bbox.y1 - t.mesh.bbox.y0;
      t.size = { w: bw, d: bd, h: t.mesh.H };
      t.fits = (bw <= bedX && bd <= bedY) || (bw <= bedY && bd <= bedX);
      for (const b of t.bins) { b.type = t; }
    });
    const byLeaf = new Map();
    for (const b of bins) {
      if (!byLeaf.has(b.leafId)) byLeaf.set(b.leafId, []);
      byLeaf.get(b.leafId).push(b);
    }
    const vol = bins.reduce((s, b) => s + b.mesh.vol, 0);
    return { layout: lay, bins, types: list, byLeaf, problems, derived: P, volume: vol };
  }

  Object.assign(G, {
    footprint, components, erode, gridLoops, roundLoop, triangulate, buildBin,
    signature, derive, computeBins, polyArea, TYPE_COLORS
  });
})(typeof window !== 'undefined' ? window : globalThis);
