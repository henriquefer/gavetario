/*
 * Gavetário — export: binary STL and ZIP (uncompressed, "store" only).
 */
(function (root) {
  'use strict';
  const G = root.Gav = root.Gav || {};

  /* parts: list of Float32Array (triangles: 9 floats each) or {pos, dx, dy} to translate. */
  function stlBinary(parts, name) {
    let n = 0;
    for (const p of parts) n += (p.pos || p).length / 9;
    const buf = new ArrayBuffer(84 + 50 * n);
    const dv = new DataView(buf);
    const head = ('Gavetario ' + (name || '')).slice(0, 79);
    for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i) & 0x7f);
    dv.setUint32(80, n, true);
    let o = 84;
    for (const part of parts) {
      const a = part.pos || part, dx = part.dx || 0, dy = part.dy || 0, dz = part.dz || 0;
      for (let k = 0; k < a.length; k += 9) {
        const ax = a[k] + dx, ay = a[k + 1] + dy, az = a[k + 2] + dz;
        const bx = a[k + 3] + dx, by = a[k + 4] + dy, bz = a[k + 5] + dz;
        const cx = a[k + 6] + dx, cy = a[k + 7] + dy, cz = a[k + 8] + dz;
        let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        const vals = [nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz];
        for (let v = 0; v < 12; v++) { dv.setFloat32(o, vals[v], true); o += 4; }
        dv.setUint16(o, 0, true); o += 2;
      }
    }
    return buf;
  }

  let CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        CRC_TABLE[n] = c >>> 0;
      }
    }
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /* files: [{name, data: Uint8Array}] -> ZIP as Uint8Array */
  function zipStore(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const chunks = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    const all = chunks.concat(central, [new Uint8Array(end.buffer)]);
    const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
    let p = 0;
    for (const c of all) { out.set(c, p); p += c.length; }
    return out;
  }

  const fmt = v => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));
  const safe = s => String(s || 'drawer').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'drawer';

  /* Moves a bin to the origin (for printing). */
  function atOrigin(mesh) {
    return { pos: mesh.pos, dx: -mesh.bbox.x0, dy: -mesh.bbox.y0, dz: 0 };
  }

  function typeFileName(t) {
    return `${t.letter}_${fmt(t.size.w)}x${fmt(t.size.d)}x${fmt(t.size.h)}mm_x${t.bins.length}.stl`;
  }

  function readme(model, res, code) {
    const P = res.derived, p = model.params;
    const t = (k, o) => G.t(k, o);
    const g = v => (v / 1000 * 1.24).toFixed(0);
    const lines = [
      `Gavetário — ${model.name}`,
      ``,
      t('rd.drawer', { w: fmt(model.drawer.w), d: fmt(model.drawer.d), h: fmt(model.drawer.h) }),
      t('rd.code'),
      code,
      ``,
      t('rd.params'),
      t('rd.walls', { n: p.walls, lw: p.lineW, t: P.t.toFixed(2) }),
      t('rd.floor', { n: p.bottomLayers, lh: p.layerH, f: P.floorT.toFixed(2) }),
      t('rd.gaps', { g: p.gap, wg: p.wallGap, tg: p.topGap }),
      t('rd.radii', { r: p.radius, f: p.fillet }),
      ``,
      t('rd.slicer'),
      t('rd.layer', { v: p.layerH }),
      t('rd.lineW', { v: p.lineW }),
      t('rd.arachne', { n: p.walls }),
      t('rd.bottom', { n: p.bottomLayers }),
      t('rd.supports'),
      ``,
      t('rd.parts', { n: res.bins.length, m: res.types.length, g: g(res.volume) })
    ];
    for (const ty of res.types) {
      lines.push(t('rd.part', { file: typeFileName(ty), n: ty.bins.length, g: g(ty.mesh.vol) }) + (ty.fits ? '' : t('rd.noFit')));
    }
    lines.push('', t('rd.pos'));
    for (const b of res.bins) {
      lines.push(`  ${b.type.letter}: x=${fmt(b.mesh.bbox.x0)} y=${fmt(b.mesh.bbox.y0)}`);
    }
    return lines.join('\n') + '\n';
  }

  function download(name, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function buildZip(model, res, code) {
    const enc = new TextEncoder();
    const files = [];
    for (const t of res.types) {
      files.push({ name: typeFileName(t), data: new Uint8Array(stlBinary([atOrigin(t.mesh)], t.letter)) });
    }
    files.push({ name: G.t('file.full'), data: new Uint8Array(stlBinary(res.bins.map(b => b.mesh.pos), model.name)) });
    files.push({ name: G.t('file.readme'), data: enc.encode(readme(model, res, code)) });
    files.push({ name: G.t('file.model'), data: enc.encode(code + '\n') });
    return zipStore(files);
  }

  Object.assign(G, { stlBinary, zipStore, crc32, buildZip, readme, download, atOrigin, typeFileName, safeName: safe, fmt });
})(typeof window !== 'undefined' ? window : globalThis);
