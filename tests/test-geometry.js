/* Geometry tests: node tests/test-geometry.js */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'app', 'js');
for (const f of ['i18n.js', 'earcut.js', 'model.js', 'geometry.js', 'export.js']) {
  const p = path.join(dir, f);
  if (fs.existsSync(p)) vm.runInThisContext(fs.readFileSync(p, 'utf8'), { filename: f });
}
const G = globalThis.Gav;

let fails = 0;
function ok(cond, msg) { if (!cond) { fails++; console.log('  ✗ ' + msg); } }

/* Checks the mesh is closed and oriented: every directed edge has exactly one opposite edge. */
function checkMesh(pos, label) {
  const key = (i) => `${pos[i]},${pos[i + 1]},${pos[i + 2]}`;
  const edges = new Map();
  let degenerate = 0;
  for (let t = 0; t < pos.length; t += 9) {
    const v = [key(t), key(t + 3), key(t + 6)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) degenerate++;
    for (let k = 0; k < 3; k++) {
      const e = v[k] + '>' + v[(k + 1) % 3];
      edges.set(e, (edges.get(e) || 0) + 1);
    }
  }
  let bad = 0;
  for (const [e, n] of edges) {
    const [a, b] = e.split('>');
    const r = edges.get(b + '>' + a) || 0;
    if (n !== 1 || r !== 1) bad++;
  }
  ok(bad === 0, `${label}: ${bad} unpaired edges`);
  ok(degenerate === 0, `${label}: ${degenerate} degenerate triangles`);
  return bad === 0;
}

function run(name, model) {
  const res = G.computeBins(model, new Map());
  console.log(`${name}: ${res.bins.length} bins, ${res.types.length} types, ${res.problems.length} problems, ` +
    `${(res.volume / 1000 * 1.24).toFixed(1)} g`);
  for (const b of res.bins) {
    checkMesh(b.mesh.pos, `${name} bin ${b.type.letter} leaf ${b.leafId}`);
    ok(b.mesh.vol > 0, `${name}: positive volume (${b.mesh.vol.toFixed(1)})`);
  }
  return res;
}

// 1. Simple drawer, 3×4 grid
let m = G.newModel('alex5');
G.makeGrid(m, 4, 3);
let r = run('grid 4x3', m);
ok(r.bins.length === 12, 'grid should have 12 bins');
ok(r.types.length <= 2, 'symmetric grid should have few types, has ' + r.types.length);

// Expected volume of a rectangular bin without radii or fillet
m = G.newModel('custom');
m.params.radius = 0; m.params.fillet = 0;
r = run('simple box', m);
{
  const P = G.derive(m.params);
  const w = 300 - 2 * P.wallGap, d = 400 - 2 * P.wallGap, H = 60 - P.topGap;
  const exp = w * d * H - (w - 2 * P.t) * (d - 2 * P.t) * (H - P.floorT);
  ok(Math.abs(r.bins[0].mesh.vol - exp) < 1, `volume ${r.bins[0].mesh.vol.toFixed(2)} expected ${exp.toFixed(2)}`);
}

// 2. Excluded area in a corner (L shape) and in the middle (hole)
m = G.newModel('alex5');
G.makeGrid(m, 2, 2);
m.zones.push({ x: 0, y: 0, w: 60, d: 80 });        // corner
m.zones.push({ x: 180, y: 330, w: 40, d: 40 });    // hole in the middle of a bin
run('areas', m);

// 3. Area that cuts a compartment in two
m = G.newModel('custom');
m.zones.push({ x: 140, y: 0, w: 20, d: 400 });
r = run('area splits', m);
ok(r.bins.length === 2, 'area in the middle should give 2 pieces');

// 4. Many splits + extreme settings
m = G.newModel('kitchen60');
G.makeGrid(m, 5, 6);
m.params.fillet = 6; m.params.radius = 5; m.params.walls = 4;
m.zones.push({ x: 200, y: 100, w: 33.3, d: 71.7 });
run('extreme', m);

// 5. Fillet larger than the bin
m = G.newModel('custom');
m.drawer.h = 12; m.params.fillet = 8;
G.makeGrid(m, 8, 8);
run('very low', m);

// 6. Tree operations
m = G.newModel('custom');
const kids = G.splitLeaf(m, m.root.id, 'x', 100);
ok(kids && kids.length === 2, 'split');
G.splitLeaf(m, kids[1].id, 'x', null, 3);
ok(m.root.kids.length === 4, 'split on the same axis should flatten: ' + m.root.kids.length);
G.setLeafSize(m, m.root.kids[0].id, 'x', 120);
let lay = G.layout(m);
ok(Math.abs(lay.leaves[0].w - 120) < 1e-6, 'setLeafSize');
G.splitLeaf(m, m.root.kids[0].id, 'y', 150);
G.removeDivider(m, m.root.id, 0);
lay = G.layout(m);
ok(m.root.kids.length === 3 && lay.leaves.length === 4, 'removeDivider: 3 children/4 leaves, has ' + m.root.kids.length + '/' + lay.leaves.length);
G.setLeafSize(m, m.root.kids[2].id, 'x', 90);
m.drawer.w = 600;
lay = G.layout(m);
const tot = m.root.kids.reduce((s, c) => s + lay.rects.get(c.id).w, 0);
ok(Math.abs(tot - (600 - 2 * lay.margin)) < 1e-6, 'resizing keeps the sum: ' + tot);
ok(Math.abs(lay.rects.get(m.root.kids[2].id).w - 90) < 1e-6, 'locked width is kept: ' + lay.rects.get(m.root.kids[2].id).w);

// 7. Shareable code
(async () => {
  const m2 = G.newModel('alex5');
  G.makeGrid(m2, 3, 2);
  G.setLeafSize(m2, G.layout(m2).leaves[0].node.id, 'x', 101.5);
  m2.zones.push({ x: 10, y: 20, w: 30, d: 40 });
  m2.params.walls = 4;
  const code = await G.encode(m2);
  const back = await G.decode(code);
  const code2 = await G.encode(back);
  ok(code === code2, 'code stable after a round trip');
  const l1 = G.layout(m2).leaves.map(l => [l.x, l.y, l.w, l.d].map(v => v.toFixed(3)).join()).join(';');
  const l2 = G.layout(back).leaves.map(l => [l.x, l.y, l.w, l.d].map(v => v.toFixed(3)).join()).join(';');
  ok(l1 === l2, 'same layout after decode');
  console.log(`code (${code.length} chars): ${code.slice(0, 60)}…  id ${G.shortHash(code)}`);

  if (G.stlBinary) {
    const res = G.computeBins(m2, new Map());
    const stl = G.stlBinary([res.bins[0].mesh.pos], 'test');
    const n = res.bins[0].mesh.pos.length / 9;
    ok(stl.byteLength === 84 + 50 * n, 'STL size');
    const zip = G.zipStore([{ name: 'a.stl', data: new Uint8Array(stl) }, { name: 'b.txt', data: new TextEncoder().encode('hello') }]);
    ok(zip.length > stl.byteLength, 'zip');
    fs.writeFileSync(path.join(__dirname, 'out-test.zip'), zip);
  }
  console.log(fails ? `\n${fails} FAILURES` : '\nAll OK');
  process.exit(fails ? 1 : 0);
})();
