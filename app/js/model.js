/*
 * Gavetário — data model.
 *
 * Units are mm. X = width (left → right), Y = depth (front → back), Z = height.
 * The origin is the front-left corner of the drawer's inside.
 *
 * The layout is a guillotine tree: each node is either a leaf (one compartment) or a cut
 * along X or Y with N children. Child sizes are in mm; when the drawer is resized, the
 * unlocked children share the space proportionally.
 */
(function (root) {
  'use strict';
  const G = root.Gav = root.Gav || {};

  const MIN = 12; // minimum compartment size (mm)
  let nextId = 1;

  const PARAM_KEYS = ['gap', 'wallGap', 'topGap', 'lineW', 'walls', 'layerH', 'bottomLayers',
    'radius', 'fillet', 'bedX', 'bedY'];

  const DEFAULT_PARAMS = {
    gap: 0.5,        // total gap between neighbouring bins
    wallGap: 1.0,    // gap between bins and drawer walls / excluded areas
    topGap: 3,       // top clearance (bin height = drawer height − this)
    lineW: 0.42,     // slicer line width
    walls: 3,        // lines per wall
    layerH: 0.2,     // layer height
    bottomLayers: 5, // solid floor layers
    radius: 2,       // outer vertical corner radius
    fillet: 3,       // inside floor-to-wall fillet (easier to pick out small parts)
    bedX: 256,
    bedY: 256
  };

  // Approximate inside dimensions: always check with a tape measure.
  const PRESETS = [
    // Display names and notes live in i18n.js ('preset.<id>' and 'note.<id>').
    { id: 'custom', w: 300, d: 400, h: 60 },
    { id: 'alex5', w: 292, d: 522, h: 62 },     // community-measured inside
    { id: 'alex9', w: 292, d: 420, h: 55 },     // inside depth 42 cm (IKEA)
    { id: 'helmer', w: 220, d: 370, h: 70 },    // inside 22 × 37 cm (IKEA)
    { id: 'kitchen60', w: 500, d: 460, h: 70 }, // typical 60 cm cabinet
    { id: 'kitchen40', w: 300, d: 460, h: 70 }, // typical 40 cm cabinet
    { id: 'desk', w: 380, d: 420, h: 55 }
  ];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const r3 = v => Math.round(v * 1000) / 1000;

  function leaf(size) {
    return { id: nextId++, size: size || 1, lock: false, h: null, off: false };
  }
  function split(axis, kids, size) {
    return { id: nextId++, size: size || 1, lock: false, axis, kids };
  }
  const isLeaf = n => !n.kids;

  function walk(n, fn, parent, index) {
    fn(n, parent || null, index == null ? -1 : index);
    if (n.kids) n.kids.forEach((c, i) => walk(c, fn, n, i));
  }

  function find(model, id) {
    let res = null;
    walk(model.root, (n, p, i) => { if (n.id === id) res = { node: n, parent: p, index: i }; });
    return res;
  }

  function newModel(presetId) {
    const p = PRESETS.find(x => x.id === presetId) || PRESETS[1];
    return {
      name: G.t ? G.t('model.new') : 'New drawer',
      preset: p.id,
      drawer: { w: p.w, d: p.d, h: p.h },
      params: Object.assign({}, DEFAULT_PARAMS),
      root: leaf(1),
      zones: []
    };
  }

  /* Minimum size of a node along an axis. */
  function minSize(n, axis) {
    if (!n.kids) return MIN;
    const m = n.kids.map(c => minSize(c, axis));
    return n.axis === axis ? m.reduce((a, b) => a + b, 0) : Math.max.apply(null, m);
  }

  /* Child sizes (mm) of a cut, given the total available length. */
  function resolveSizes(n, total) {
    const k = n.kids;
    let lockSum = 0, freeSum = 0, freeN = 0;
    for (const c of k) {
      if (c.lock) lockSum += c.size; else { freeSum += c.size; freeN++; }
    }
    const rem = total - lockSum;
    if (freeN > 0 && freeSum > 0 && rem >= freeN * MIN * 0.5) {
      return k.map(c => c.lock ? c.size : c.size * rem / freeSum);
    }
    const all = lockSum + freeSum;
    return k.map(c => c.size * total / all);
  }

  /* Margin between the drawer wall and the cell grid (wall gap − half the bin gap). */
  function margin(model) {
    const p = model.params || DEFAULT_PARAMS;
    return Math.max(0, (+p.wallGap || 0) - (+p.gap || 0) / 2);
  }

  /* Computes the rectangles of every node, the leaves and the dividers. */
  function layout(model) {
    const m = margin(model);
    const rects = new Map();
    const leaves = [];
    const dividers = [];
    (function rec(n, x, y, w, d, parent, index) {
      rects.set(n.id, { x, y, w, d, parent, index, node: n });
      if (!n.kids) { leaves.push({ node: n, x, y, w, d, parent, index }); return; }
      const ax = n.axis === 'x';
      const sizes = resolveSizes(n, ax ? w : d);
      let pos = ax ? x : y;
      for (let i = 0; i < n.kids.length; i++) {
        const s = sizes[i];
        if (ax) rec(n.kids[i], pos, y, s, d, n, i);
        else rec(n.kids[i], x, pos, w, s, n, i);
        pos += s;
        if (i < n.kids.length - 1) {
          dividers.push({ parent: n, i, axis: n.axis, pos, a: ax ? y : x, b: ax ? y + d : x + w });
        }
      }
    })(model.root, m, m, model.drawer.w - 2 * m, model.drawer.d - 2 * m, null, -1);
    return { rects, leaves, dividers, margin: m };
  }

  function totalOf(lay, n) {
    const r = lay.rects.get(n.id);
    return n.axis === 'x' ? r.w : r.d;
  }

  function materialize(lay, n) {
    if (!n.kids) return;
    const sizes = resolveSizes(n, totalOf(lay, n));
    n.kids.forEach((c, i) => { c.size = sizes[i]; });
  }

  function materializeAll(model) {
    const lay = layout(model);
    walk(model.root, n => materialize(lay, n));
    model.root.size = 1;
  }

  /* Keeps the tree canonical: no single-child cuts and no nested cuts on the same axis. */
  function normalize(model) {
    function rec(n) {
      if (!n.kids) return n;
      n.kids = n.kids.map(rec);
      const flat = [];
      for (const c of n.kids) {
        if (c.kids && c.axis === n.axis) {
          const sizes = resolveSizes(c, c.size);
          c.kids.forEach((g, i) => { g.size = sizes[i]; g.lock = false; flat.push(g); });
        } else flat.push(c);
      }
      n.kids = flat;
      if (n.kids.length === 1) {
        const c = n.kids[0];
        const keep = { size: n.size, lock: n.lock };
        if (c.kids) { n.axis = c.axis; n.kids = c.kids; }
        else {
          delete n.axis; delete n.kids;
          n.id = c.id; n.h = c.h; n.off = c.off;
        }
        n.size = keep.size; n.lock = keep.lock;
        return rec(n);
      }
      return n;
    }
    model.root = rec(model.root);
  }

  /* Splits a leaf. at = position (mm) from the start of the leaf; parts = number of parts. */
  function splitLeaf(model, id, axis, at, parts) {
    const lay = layout(model);
    const r = lay.rects.get(id);
    if (!r || r.node.kids) return null;
    const node = r.node;
    const len = axis === 'x' ? r.w : r.d;
    parts = parts || 2;
    let sizes;
    if (at != null && parts === 2) {
      if (len < 2 * MIN) return null;
      const a = clamp(at, MIN, len - MIN);
      sizes = [a, len - a];
    } else {
      if (len / parts < MIN) return null;
      sizes = new Array(parts).fill(len / parts);
    }
    const props = { h: node.h, off: node.off };
    const parent = r.parent;
    if (parent && parent.axis === axis) {
      materialize(lay, parent);
      const idx = parent.kids.indexOf(node);
      const news = sizes.map((s, k) => {
        const l = k === 0 ? node : leaf();
        l.size = s; l.lock = false; l.h = props.h; l.off = props.off;
        return l;
      });
      parent.kids.splice(idx, 1, ...news);
      return news;
    }
    const kids = sizes.map(s => { const l = leaf(s); l.h = props.h; l.off = props.off; return l; });
    node.axis = axis;
    node.kids = kids;
    delete node.h; delete node.off;
    return kids;
  }

  /* Moves divider i of a cut to the absolute position pos (mm). */
  function moveDivider(model, parentId, i, pos) {
    const lay = layout(model);
    const r = lay.rects.get(parentId);
    if (!r) return;
    const p = r.node;
    const ax = p.axis === 'x';
    const sizes = resolveSizes(p, ax ? r.w : r.d);
    const start = ax ? r.x : r.y;
    let before = 0;
    for (let k = 0; k < i; k++) before += sizes[k];
    const pair = sizes[i] + sizes[i + 1];
    const minA = minSize(p.kids[i], p.axis), minB = minSize(p.kids[i + 1], p.axis);
    const a = clamp(pos - start - before, minA, pair - minB);
    sizes[i] = a;
    sizes[i + 1] = pair - a;
    p.kids.forEach((c, k) => { c.size = sizes[k]; });
  }

  /* Removes divider i of a cut, merging the two compartments. */
  function removeDivider(model, parentId, i) {
    const lay = layout(model);
    const r = lay.rects.get(parentId);
    if (!r || !r.node.kids) return null;
    const p = r.node;
    materialize(lay, p);
    const A = p.kids[i], B = p.kids[i + 1];
    let M;
    if (!A.kids && !B.kids) M = A;
    else if (A.kids && !B.kids) M = A;
    else if (!A.kids && B.kids) M = B;
    else M = A.size >= B.size ? A : B;
    M.size = A.size + B.size;
    M.lock = false;
    p.kids.splice(i, 2, M);
    normalize(model);
    return M;
  }

  /* Branch (node + parent) that controls a leaf's size along an axis. */
  function branchFor(model, leafId, axis) {
    let f = find(model, leafId);
    if (!f) return null;
    let node = f.node, parent = f.parent;
    while (parent && parent.axis !== axis) {
      node = parent;
      parent = find(model, parent.id).parent;
    }
    return parent ? { node, parent, index: parent.kids.indexOf(node) } : null;
  }

  /* Sets a leaf's width (axis 'x') or depth ('y') in mm and locks that value. */
  function setLeafSize(model, leafId, axis, value) {
    const br = branchFor(model, leafId, axis);
    if (!br) return false;
    const lay = layout(model);
    const P = br.parent, k = br.index, n = P.kids.length;
    const total = totalOf(lay, P);
    const sizes = resolveSizes(P, total);
    const mins = P.kids.map(c => minSize(c, axis));
    const othersMin = mins.reduce((a, b) => a + b, 0) - mins[k];
    const v = clamp(value, mins[k], total - othersMin);
    let diff = v - sizes[k];
    sizes[k] = v;
    const order = [];
    for (let s = 1; s < n; s++) {
      if (k + s < n) order.push(k + s);
      if (k - s >= 0) order.push(k - s);
    }
    const pass = onlyFree => {
      for (const j of order) {
        if (Math.abs(diff) < 1e-9) break;
        if (onlyFree && P.kids[j].lock) continue;
        const take = diff > 0 ? Math.min(sizes[j] - mins[j], diff) : diff;
        if (take <= 0 && diff > 0) continue;
        sizes[j] -= take;
        diff -= take;
      }
    };
    pass(true);
    pass(false);
    P.kids.forEach((c, j) => { c.size = sizes[j]; });
    br.node.lock = true;
    return true;
  }

  function setLock(model, leafId, axis, locked) {
    const br = branchFor(model, leafId, axis);
    if (!br) return;
    if (locked) {
      const lay = layout(model);
      materialize(lay, br.parent);
    }
    br.node.lock = !!locked;
  }

  function makeGrid(model, rows, cols) {
    rows = Math.max(1, rows | 0);
    cols = Math.max(1, cols | 0);
    const row = () => cols > 1 ? split('x', Array.from({ length: cols }, () => leaf(1))) : leaf(1);
    model.root = rows > 1 ? split('y', Array.from({ length: rows }, row)) : row();
  }

  function clampZones(model) {
    const W = model.drawer.w, D = model.drawer.d;
    model.zones = model.zones.filter(z => {
      z.x = clamp(z.x, 0, W); z.y = clamp(z.y, 0, D);
      z.w = clamp(z.w, 0, W - z.x); z.d = clamp(z.d, 0, D - z.y);
      return z.w >= 1 && z.d >= 1;
    });
  }

  /* ---------- Serialization ---------- */

  function toPlain(model, withIds) {
    materializeAll(model);
    const enc = n => {
      const o = { s: r3(n.size) };
      if (withIds) o.i = n.id;
      if (n.lock) o.l = 1;
      if (n.kids) { o.a = n.axis; o.k = n.kids.map(enc); }
      else {
        if (n.h != null) o.h = r3(n.h);
        if (n.off) o.o = 1;
      }
      return o;
    };
    return {
      v: 1,
      n: model.name,
      p: model.preset || '',
      d: [r3(model.drawer.w), r3(model.drawer.d), r3(model.drawer.h)],
      q: PARAM_KEYS.map(k => model.params[k]),
      t: enc(model.root),
      z: model.zones.map(z => [z.x, z.y, z.w, z.d].map(r3))
    };
  }

  function fromPlain(o) {
    if (!o || o.v !== 1 || !o.t || !o.d) throw new Error('Formato de modelo desconhecido');
    let maxId = 0;
    const dec = e => {
      const n = { id: e.i != null ? e.i : 0, size: +e.s || 1, lock: !!e.l };
      if (e.k && e.k.length) { n.axis = e.a === 'y' ? 'y' : 'x'; n.kids = e.k.map(dec); }
      else { n.h = e.h != null ? +e.h : null; n.off = !!e.o; }
      if (n.id > maxId) maxId = n.id;
      return n;
    };
    const rootNode = dec(o.t);
    nextId = Math.max(nextId, maxId + 1);
    walk(rootNode, n => { if (!n.id) n.id = nextId++; });
    const params = Object.assign({}, DEFAULT_PARAMS);
    if (Array.isArray(o.q)) PARAM_KEYS.forEach((k, i) => { if (o.q[i] != null && isFinite(o.q[i])) params[k] = +o.q[i]; });
    const model = {
      name: o.n || (G.t ? G.t('save.untitled') : 'Untitled'),
      preset: o.p || 'custom',
      drawer: { w: +o.d[0], d: +o.d[1], h: +o.d[2] },
      params,
      root: rootNode,
      zones: (o.z || []).map(a => ({ x: +a[0], y: +a[1], w: +a[2], d: +a[3] }))
    };
    normalize(model);
    return model;
  }

  function b64u(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function pipeBytes(bytes, stream) {
    const s = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  /* Shareable, reversible model code (recreates the exact model). */
  async function encode(model) {
    const json = JSON.stringify(toPlain(model, false));
    const bytes = new TextEncoder().encode(json);
    if (typeof CompressionStream !== 'undefined') {
      try {
        return 'GV1.' + b64u(await pipeBytes(bytes, new CompressionStream('deflate-raw')));
      } catch (e) { /* fall back to the uncompressed format */ }
    }
    return 'GV0.' + b64u(bytes);
  }

  async function decode(code) {
    code = String(code || '').trim();
    const m = code.match(/(GV[01])\.([A-Za-z0-9_-]+)/);
    if (!m) throw new Error(G.t ? G.t('err.code') : 'Invalid code');
    let bytes = unb64u(m[2]);
    if (m[1] === 'GV1') {
      if (typeof DecompressionStream === 'undefined') throw new Error(G.t ? G.t('err.decomp') : 'No decompression');
      bytes = await pipeBytes(bytes, new DecompressionStream('deflate-raw'));
    }
    return fromPlain(JSON.parse(new TextDecoder().decode(bytes)));
  }

  /* Short hash (32-bit FNV-1a) to tell codes apart at a glance. */
  function shortHash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  Object.assign(G, {
    MIN, PRESETS, DEFAULT_PARAMS, PARAM_KEYS, margin,
    clamp, leaf, split, isLeaf, walk, find, newModel, minSize, resolveSizes, layout,
    materialize, materializeAll, normalize, splitLeaf, moveDivider, removeDivider,
    branchFor, setLeafSize, setLock, makeGrid, clampZones,
    toPlain, fromPlain, encode, decode, shortHash
  });
})(typeof window !== 'undefined' ? window : globalThis);
