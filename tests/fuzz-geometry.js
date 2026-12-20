/* Fuzz: random layouts and areas; every mesh must be watertight. node tests/fuzz-geometry.js [n] */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..', 'app', 'js');
for (const f of ['i18n.js', 'earcut.js', 'model.js', 'geometry.js']) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f });
const G = globalThis.Gav;
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = a => a[Math.floor(rnd() * a.length)];
function watertight(pos) {
  const key = i => `${pos[i]},${pos[i + 1]},${pos[i + 2]}`;
  const E = new Map();
  for (let t = 0; t < pos.length; t += 9) {
    const v = [key(t), key(t + 3), key(t + 6)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) return 'degenerate';
    for (let k = 0; k < 3; k++) { const e = v[k] + '>' + v[(k + 1) % 3]; E.set(e, (E.get(e) || 0) + 1); }
  }
  for (const [e, n] of E) { const [a, b] = e.split('>'); if (n !== 1 || (E.get(b + '>' + a) || 0) !== 1) return 'edge ' + e; }
  return null;
}
const N = +process.argv[2] || 300;
let bins = 0, bad = 0, problems = 0;
for (let it = 0; it < N; it++) {
  const m = G.newModel('custom');
  m.drawer = { w: 100 + Math.round(rnd() * 500), d: 100 + Math.round(rnd() * 500), h: 20 + Math.round(rnd() * 100) };
  Object.assign(m.params, { walls: pick([2, 3, 4]), radius: pick([0, 1, 2, 3.5, 6]), fillet: pick([0, 2, 3, 5]), gap: pick([0, 0.5, 1]), wallGap: pick([0.5, 1, 2]) });
  for (let s = 0; s < 1 + rnd() * 8; s++) {
    const leaves = G.layout(m).leaves;
    const lf = pick(leaves);
    const ax = rnd() < 0.5 ? 'x' : 'y';
    G.splitLeaf(m, lf.node.id, ax, (ax === 'x' ? lf.w : lf.d) * (0.2 + rnd() * 0.6));
  }
  for (let z = 0; z < rnd() * 4; z++) {
    m.zones.push({ x: Math.round(rnd() * m.drawer.w * 0.8), y: Math.round(rnd() * m.drawer.d * 0.8), w: 5 + Math.round(rnd() * 120), d: 5 + Math.round(rnd() * 120) });
  }
  G.clampZones(m);
  const r = G.computeBins(m, new Map());
  problems += r.problems.length;
  for (const b of r.bins) {
    bins++;
    const err = watertight(b.mesh.pos) || (b.mesh.vol > 0 ? null : 'volume ' + b.mesh.vol);
    if (err) { bad++; if (bad < 6) console.log('it', it, 'leaf', b.leafId, err, JSON.stringify({ d: m.drawer, p: m.params, z: m.zones, raw: b.mesh.rawOuter })); }
  }
}
console.log(`${N} models, ${bins} bins, ${problems} compartments without a bin (narrow/covered), ${bad} bad meshes`);
process.exit(bad ? 1 : 0);
