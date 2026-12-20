/*
 * Gavetário — application: state, panels, inspector, history, storage and export.
 */
(function () {
  'use strict';
  const G = window.Gav;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const LS_MODELS = 'gavetario.models.v1';
  const LS_CURRENT = 'gavetario.current.v1';
  const LS_UI = 'gavetario.ui.v1';
  const fmt = v => G.fmtNum(v);
  const t = (k, p) => G.t(k, p);
  const fx2 = v => G.fmtFixed(v, 2);
  const LS_LANG = 'gavetario.lang';
  const num = v => +(+v).toFixed(2);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const gramsOf = vol => vol / 1000 * 1.24;

  const ICON_LOCK = '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  const ICON_UNLOCK = '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>';

  const app = {
    model: null,
    res: null,
    sel: null,
    cache: new Map(),
    undoStack: [],
    redoStack: [],
    storageId: null,
    code: '',
    lastSavedCode: null,
    scrubbing: false
  };
  window.gavetario = app; // handy for debugging in the console

  /* ---------- history ---------- */

  function snapshot() {
    return JSON.stringify({ m: G.toPlain(app.model, true), sel: app.sel, sid: app.storageId });
  }
  function restore(s) {
    const o = JSON.parse(s);
    app.model = G.fromPlain(o.m);
    app.sel = o.sel;
  }
  app.begin = function () {
    app.undoStack.push(snapshot());
    if (app.undoStack.length > 200) app.undoStack.shift();
    app.redoStack.length = 0;
  };
  app.discard = function () { app.undoStack.pop(); updateUndoButtons(); };
  function undo() {
    if (!app.undoStack.length) return;
    app.redoStack.push(snapshot());
    restore(app.undoStack.pop());
    app.changed();
  }
  function redo() {
    if (!app.redoStack.length) return;
    app.undoStack.push(snapshot());
    restore(app.redoStack.pop());
    app.changed();
  }
  function updateUndoButtons() {
    $('#btnUndo').disabled = !app.undoStack.length;
    $('#btnRedo').disabled = !app.redoStack.length;
  }

  /* ---------- update cycle ---------- */

  function recompute() {
    app.res = G.computeBins(app.model, app.cache);
    validateSelection();
  }

  function validateSelection() {
    const s = app.sel;
    if (!s) return;
    const lay = app.res.layout;
    if (s.kind === 'leaf') {
      const r = lay.rects.get(s.id);
      if (!r || r.node.kids) app.sel = null;
    } else if (s.kind === 'zone') {
      if (!app.model.zones[s.index]) app.sel = null;
    } else if (s.kind === 'divider') {
      const r = lay.rects.get(s.parentId);
      if (!r || !r.node.kids || s.i >= r.node.kids.length - 1) app.sel = null;
    }
  }

  let persistTimer = 0;
  app.changed = function (opts) {
    opts = opts || {};
    recompute();
    editor.draw();
    if (view3d && !view3d.failed) view3d.setScene(app.model, app.res, selLeafId());
    // don't rebuild the inspector while a label is being dragged or focus moves between its fields
    const focusedInside = $('#inspector').contains(document.activeElement);
    if (!app.scrubbing && !(focusedInside && inspectorKey() === lastInspectorKey)) renderInspector();
    renderStatus();
    syncInputs();
    updateUndoButtons();
    if (!opts.live) {
      clearTimeout(persistTimer);
      persistTimer = setTimeout(persist, 250);
    }
  };

  app.select = function (sel, silent) {
    app.sel = sel;
    if (silent) return;
    editor.draw();
    if (view3d && !view3d.failed) view3d.setScene(app.model, app.res, selLeafId());
    renderInspector();
  };

  app.toast = toast;

  function selLeafId() { return app.sel && app.sel.kind === 'leaf' ? app.sel.id : null; }

  /* ---------- storage ---------- */

  async function persist() {
    try {
      app.code = await G.encode(app.model);
    } catch (e) {
      console.error(e);
      return;
    }
    $('#modelId').textContent = '#' + G.shortHash(app.code);
    try {
      localStorage.setItem(LS_CURRENT, JSON.stringify({ code: app.code, sid: app.storageId }));
    } catch (e) { /* out of space */ }
    try {
      history.replaceState(null, '', '#m=' + app.code);
    } catch (e) { /* some file:// contexts don't allow it */ }
    updateSavedState();
  }

  function updateSavedState() {
    const el = $('#savedState');
    if (!app.storageId) el.textContent = t('state.unsaved');
    else el.textContent = t(app.code === app.lastSavedCode ? 'state.saved' : 'state.dirty');
  }

  function loadModels() {
    try { return JSON.parse(localStorage.getItem(LS_MODELS)) || []; } catch (e) { return []; }
  }
  function storeModels(list) {
    try {
      localStorage.setItem(LS_MODELS, JSON.stringify(list));
      return true;
    } catch (e) {
      toast(t('save.full'));
      return false;
    }
  }

  async function saveCurrent(asCopy) {
    app.model.name = $('#modelName').value.trim() || t('save.untitled');
    const code = await G.encode(app.model);
    app.code = code;
    const list = loadModels();
    const entry = {
      id: app.storageId,
      name: app.model.name,
      code,
      dims: `${fmt(app.model.drawer.w)} × ${fmt(app.model.drawer.d)} × ${fmt(app.model.drawer.h)} mm`,
      bins: app.res.bins.length,
      types: app.res.types.length,
      updated: new Date().toISOString(),
      thumb: editor.thumbnail(192, 128)
    };
    const idx = list.findIndex(x => x.id === app.storageId);
    if (asCopy || idx < 0) {
      entry.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      if (asCopy) entry.name += t('save.copySuffix');
      list.unshift(entry);
    } else {
      list.splice(idx, 1);
      list.unshift(entry);
    }
    if (!storeModels(list)) return;
    if (!asCopy) {
      app.storageId = entry.id;
      app.lastSavedCode = code;
    }
    persist();
    toast(asCopy ? t('save.copy') : t('save.ok', { name: entry.name }));
  }

  function isDirty() {
    return app.res && app.res.layout.leaves.length > 1 && app.code !== app.lastSavedCode;
  }

  function loadModel(model, sid, savedCode) {
    app.model = model;
    app.storageId = sid || null;
    app.lastSavedCode = savedCode || null;
    app.sel = null;
    app.undoStack.length = 0;
    app.redoStack.length = 0;
    $('#modelName').value = model.name;
    recompute();
    editor.fit();
    if (view3d && !view3d.failed) { view3d.drawerKey = ''; }
    app.changed();
  }

  function demoModel() {
    const m = G.newModel('alex5');
    m.name = t('model.demo');
    const L = G.leaf, S = G.split;
    const row = (sizes) => S('x', sizes.map(s => { const l = L(s); return l; }));
    m.root = S('y', [row([1, 1, 1]), row([1, 1]), row([2, 1, 1])]);
    m.root.kids[0].size = 125; m.root.kids[1].size = 145; m.root.kids[2].size = 250;
    return m;
  }

  /* ---------- left panel ---------- */

  const bindings = new Map(); // id -> {get, set, min, max, step}

  function bindNum(id, get, set, opts) {
    const el = document.getElementById(id);
    opts = opts || {};
    const min = el.min !== '' ? +el.min : -Infinity, max = el.max !== '' ? +el.max : Infinity;
    const step = opts.step || +el.step || 1;
    const b = { el, get, set, min, max, step, live: opts.live !== false };
    bindings.set(id, b);
    el.addEventListener('change', () => {
      const raw = String(el.value).replace(',', '.').trim();
      if (raw === '' && opts.allowEmpty) { app.begin(); set(null); app.changed(); return; }
      const v = parseFloat(raw);
      if (!isFinite(v)) { el.value = num(get()); return; }
      app.begin();
      set(G.clamp(v, min, max));
      app.changed();
    });
    el.addEventListener('keydown', e => { if (e.key === 'Enter') el.blur(); });
    return b;
  }

  function syncInputs() {
    for (const [, b] of bindings) {
      if (!document.body.contains(b.el)) continue;
      if (document.activeElement === b.el && !app.scrubbing) continue;
      const v = b.get();
      if (v == null) { b.el.value = ''; continue; }
      b.el.value = num(v);
    }
    $('#pWalls').value = String(app.model.params.walls);
    $('#preset').value = app.model.preset || 'custom';
    const p = G.PRESETS.find(x => x.id === app.model.preset);
    $('#presetNote').textContent = p && p.id !== 'custom' ? t('note.' + p.id) : '';
    if (document.activeElement !== $('#modelName')) $('#modelName').value = app.model.name;
    const P = app.res.derived;
    const p0 = app.model.params;
    const hDefault = app.model.drawer.h - p0.topGap;
    $('#printSummary').innerHTML =
      `${t('print.sumWall')}: <b>${p0.walls} × ${fx2(p0.lineW)} = ${fx2(P.t)} mm</b><br>` +
      `${t('print.sumFloor')}: <b>${p0.bottomLayers} × ${fx2(p0.layerH)} = ${fx2(P.floorT)} mm</b><br>` +
      `${t('print.sumHeight')}: <b>${fmt(hDefault)} mm</b> ${t('print.sumHeightNote')}`;
  }

  function setupLeftPanel() {
    const sel = $('#preset');
    fillSelects();
    sel.addEventListener('change', () => {
      const p = G.PRESETS.find(x => x.id === sel.value);
      if (!p) return;
      app.begin();
      app.model.preset = p.id;
      if (p.id !== 'custom') Object.assign(app.model.drawer, { w: p.w, d: p.d, h: p.h });
      G.clampZones(app.model);
      app.changed();
      if (view3d && !view3d.failed) view3d.fit(app.model);
      editor.fit();
    });
    const dim = k => v => { app.model.drawer[k] = v; app.model.preset = 'custom'; G.clampZones(app.model); };
    bindNum('dW', () => app.model.drawer.w, dim('w'));
    bindNum('dD', () => app.model.drawer.d, dim('d'));
    bindNum('dH', () => app.model.drawer.h, dim('h'));
    const par = k => [() => app.model.params[k], v => { app.model.params[k] = v; }];
    bindNum('pGap', ...par('gap'));
    bindNum('pWallGap', ...par('wallGap'));
    bindNum('pTopGap', ...par('topGap'));
    bindNum('pRadius', ...par('radius'));
    bindNum('pFillet', ...par('fillet'));
    bindNum('pLineW', ...par('lineW'));
    bindNum('pBottom', () => app.model.params.bottomLayers, v => { app.model.params.bottomLayers = Math.round(v); });
    bindNum('pLayer', ...par('layerH'));
    bindNum('pBedX', ...par('bedX'));
    bindNum('pBedY', ...par('bedY'));
    $('#pWalls').addEventListener('change', e => {
      app.begin();
      app.model.params.walls = +e.target.value;
      app.changed();
    });
    // quick grid (not part of the model)
    const q = { rows: 3, cols: 3 };
    bindings.set('qRows', { el: $('#qRows'), get: () => q.rows, set: v => { q.rows = Math.round(v); }, min: 1, max: 30, step: 1, local: true });
    bindings.set('qCols', { el: $('#qCols'), get: () => q.cols, set: v => { q.cols = Math.round(v); }, min: 1, max: 30, step: 1, local: true });
    $('#qRows').addEventListener('change', e => { q.rows = G.clamp(Math.round(+e.target.value) || 1, 1, 30); });
    $('#qCols').addEventListener('change', e => { q.cols = G.clamp(Math.round(+e.target.value) || 1, 1, 30); });
    $('#btnGrid').addEventListener('click', () => {
      if (app.model.root.kids && !confirm(t('quick.confirm', { r: q.rows, c: q.cols }))) return;
      app.begin();
      G.makeGrid(app.model, q.rows, q.cols);
      app.sel = null;
      app.changed();
    });
    $('#btnClear').addEventListener('click', () => {
      if (!app.model.root.kids) return;
      app.begin();
      app.model.root = G.leaf(1);
      app.sel = null;
      app.changed();
    });
    $('#modelName').addEventListener('change', e => {
      app.begin();
      app.model.name = e.target.value.trim() || t('save.untitled');
      app.changed();
    });
    $('#modelName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  }

  /* ---------- drag labels to change values ---------- */

  function setupScrub() {
    let st = null;
    document.addEventListener('pointerdown', e => {
      const lbl = e.target.closest('.scrub[data-target]');
      if (!lbl) return;
      const b = bindings.get(lbl.dataset.target);
      if (!b || b.el.disabled) return;
      e.preventDefault();
      lbl.setPointerCapture(e.pointerId);
      let v0 = b.get();
      if (v0 == null) v0 = b.placeholder ? b.placeholder() : 0;
      st = { lbl, b, x: e.clientX, v0, moved: false, began: false };
    });
    document.addEventListener('pointermove', e => {
      if (!st) return;
      const dx = e.clientX - st.x;
      if (!st.moved && Math.abs(dx) < 3) return;
      if (!st.began) {
        st.began = true;
        if (!st.b.local) app.begin();
        app.scrubbing = true;
        document.body.style.cursor = 'ew-resize';
      }
      st.moved = true;
      const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
      const step = st.b.step;
      let v = st.v0 + Math.round(dx / 4) * step * mult;
      v = G.clamp(Math.round(v / (step * Math.min(mult, 1))) * (step * Math.min(mult, 1)), st.b.min, st.b.max);
      st.b.set(num(v));
      st.b.el.value = num(v);
      if (!st.b.local) app.changed({ live: true });
    });
    const end = () => {
      if (!st) return;
      const s = st;
      st = null;
      document.body.style.cursor = '';
      app.scrubbing = false;
      if (s.moved) {
        if (!s.b.local) app.changed();
      } else {
        s.b.el.focus();
        s.b.el.select && s.b.el.select();
      }
    };
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  }

  /* ---------- inspector ---------- */

  function typesCard() {
    const res = app.res;
    if (!res.bins.length) return '';
    const rows = res.types.map(t => `
      <div class="type-row">
        <div class="swatch" style="background:${t.color}">${t.letter}</div>
        <div><div class="dims">${fmt(t.size.w)} × ${fmt(t.size.d)} × ${fmt(t.size.h)} mm</div>
          <div class="meta">${G.t('types.each', { g: Math.round(gramsOf(t.mesh.vol)) })}${t.fits ? '' : ` · <span style="color:var(--danger)">${G.t('types.noFit')}</span>`}</div></div>
        <div class="cnt">×${t.bins.length}</div>
      </div>`).join('');
    return `<div class="card"><h2>${G.t('types.title')}</h2><div class="types">${rows}</div>
      <p class="note">${G.t('types.note')}</p></div>`;
  }

  let lastInspectorKey = '';
  function inspectorKey() {
    const s = app.sel;
    return s ? [s.kind, s.id, s.index, s.parentId, s.i].join(':') : '';
  }

  function renderInspector() {
    const el = $('#inspector');
    lastInspectorKey = inspectorKey();
    for (const id of Array.from(bindings.keys())) if (id.startsWith('i')) bindings.delete(id);
    const s = app.sel;
    if (s && s.kind === 'leaf') el.innerHTML = leafHTML(s.id) + typesCard();
    else if (s && s.kind === 'zone') el.innerHTML = zoneHTML(s.index) + typesCard();
    else if (s && s.kind === 'divider') el.innerHTML = dividerHTML(s) + typesCard();
    else el.innerHTML = emptyHTML() + typesCard();
    if (s && s.kind === 'leaf') bindLeaf(s.id);
    if (s && s.kind === 'zone') bindZone(s.index);
    if (s && s.kind === 'divider') bindDivider(s);
    syncInputs();
  }

  function emptyHTML() {
    return `<div class="card empty-insp"><h2>${t('how.title')}</h2>
      <ol>${[1, 2, 3, 4, 5].map(i => `<li>${t('how.' + i)}</li>`).join('')}</ol></div>`;
  }

  function leafHTML(id) {
    const T = G.t;
    const lay = app.res.layout, r = lay.rects.get(id), node = r.node;
    const bins = app.res.byLeaf.get(id) || [];
    const prob = app.res.problems.find(p => p.leafId === id);
    const bx = G.branchFor(app.model, id, 'x'), by = G.branchFor(app.model, id, 'y');
    const t = bins[0] && bins[0].type;
    const hDef = app.model.drawer.h - app.model.params.topGap;
    const title = node.off ? T('leaf.emptyTitle') : t ? T('leaf.bin', { l: bins.map(b => b.type.letter).join(' + ') }) : T('leaf.title');
    const sub = t ? (t.bins.length > 1 ? T('leaf.same', { n: t.bins.length }) : T('leaf.unique')) : node.off ? T('leaf.noBin') : '';
    let info = '';
    if (bins.length) {
      const m = bins[0].mesh;
      const g = bins.reduce((s, b) => s + gramsOf(b.mesh.vol), 0);
      info = `<dl class="kv">
        <dt>${T('leaf.ext')}</dt><dd>${fmt(m.bbox.x1 - m.bbox.x0)} × ${fmt(m.bbox.y1 - m.bbox.y0)} × ${fmt(m.H)} mm</dd>
        <dt>${T('leaf.int')}</dt><dd>${fmt(m.ibox.x1 - m.ibox.x0)} × ${fmt(m.ibox.y1 - m.ibox.y0)} × ${fmt(m.H - app.res.derived.floorT)} mm</dd>
        <dt>${T('leaf.fil')}</dt><dd>${T('leaf.filVal', { g: Math.round(g) })}</dd>
        ${m.fillet < app.model.params.fillet - 0.01 ? `<dt>${T('leaf.fillet')}</dt><dd>${T('leaf.filletVal', { v: fmt(m.fillet) })}</dd>` : ''}
        ${bins.length > 1 ? `<dt>${T('leaf.pieces')}</dt><dd>${T('leaf.piecesVal', { n: bins.length })}</dd>` : ''}
      </dl>` + (t.fits ? '' : `<div class="warnbox">${T('leaf.bedWarn', { w: fmt(t.size.w), d: fmt(t.size.d), bx: fmt(app.model.params.bedX), by: fmt(app.model.params.bedY) })}</div>`);
    }
    if (prob && !bins.length && !node.off) {
      const msg = ['narrow', 'low', 'covered', 'empty'].includes(prob.error) ? T('leaf.err.' + prob.error) : prob.error;
      info += `<div class="warnbox">${msg}</div>`;
    }
    const lockBtn = (axis, br) => br
      ? `<button class="icon lock ${br.node.lock ? 'on' : ''}" data-lock="${axis}" title="${T(br.node.lock ? 'leaf.locked' : 'leaf.lock')}">${br.node.lock ? ICON_LOCK : ICON_UNLOCK}</button>`
      : `<button class="icon lock" disabled title="${T('leaf.full')}">${ICON_UNLOCK}</button>`;
    return `<div class="card">
      <div class="insp-title">
        <div class="swatch" style="background:${t ? t.color : '#eee'}">${t ? t.letter : '–'}</div>
        <div><h3>${title}</h3><div class="insp-sub">${sub}</div></div>
      </div>
      <div class="fields">
        <div class="lockrow"><label class="field"><span class="lbl scrub" data-target="iW">${T('drawer.w')}</span><input type="number" id="iW" step="0.5" min="${G.MIN}" max="2000" ${bx ? '' : 'disabled'}></label>${lockBtn('x', bx)}</div>
        <div class="lockrow"><label class="field"><span class="lbl scrub" data-target="iD">${T('drawer.d')}</span><input type="number" id="iD" step="0.5" min="${G.MIN}" max="2000" ${by ? '' : 'disabled'}></label>${lockBtn('y', by)}</div>
      </div>
      <div class="lockrow" style="margin-top:8px">
        <label class="field"><span class="lbl scrub" data-target="iH">${T('leaf.height')}</span><input type="number" id="iH" step="1" min="3" max="${app.model.drawer.h}" placeholder="${T('leaf.auto', { v: fmt(hDef) })}"></label>
        <button class="icon lock" id="iHauto" title="${T('leaf.autoTip')}" ${node.h == null ? 'disabled' : ''}>A</button>
      </div>
      <label class="toggle"><input type="checkbox" id="iOff" ${node.off ? 'checked' : ''}> ${T('leaf.off')}</label>
      ${info}
      <p class="note">${T('leaf.note', { g: fmt(app.model.params.gap) })}</p>
    </div>
    <div class="card"><h2>${T('leaf.splitTitle')}</h2>
      <div class="btn-grid">
        <button id="iSplitX" title="V"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>${T('leaf.halfX')}</button>
        <button id="iSplitY" title="H"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/></svg>${T('leaf.halfY')}</button>
      </div>
      <div class="split-n">
        <input type="number" id="iParts" min="2" max="20" step="1" value="3" aria-label="${T('leaf.parts')}">
        <button id="iSplitNX">${T('leaf.partsX')}</button>
        <button id="iSplitNY">${T('leaf.partsY')}</button>
      </div>
      <div class="btn-grid" style="margin-top:8px">
        <button class="full danger" id="iMerge" ${r.parent ? '' : 'disabled'}>${T('leaf.merge')}</button>
      </div>
    </div>`;
  }

  function bindLeaf(id) {
    const get = axis => () => { const r = app.res.layout.rects.get(id); return r ? (axis === 'x' ? r.w : r.d) : 0; };
    bindNum('iW', get('x'), v => G.setLeafSize(app.model, id, 'x', v));
    bindNum('iD', get('y'), v => G.setLeafSize(app.model, id, 'y', v));
    const hb = bindNum('iH', () => { const r = app.res.layout.rects.get(id); return r && r.node.h != null ? r.node.h : null; },
      v => { const n = G.find(app.model, id); if (n) n.node.h = v == null ? null : Math.max(app.res.derived.floorT + 2, v); },
      { allowEmpty: true });
    hb.placeholder = () => app.model.drawer.h - app.model.params.topGap;
    $$('#inspector [data-lock]').forEach(b => b.addEventListener('click', () => {
      const axis = b.dataset.lock;
      const br = G.branchFor(app.model, id, axis);
      if (!br) return;
      app.begin();
      G.setLock(app.model, id, axis, !br.node.lock);
      app.changed();
    }));
    $('#iHauto').addEventListener('click', () => {
      app.begin();
      G.find(app.model, id).node.h = null;
      app.changed();
    });
    $('#iOff').addEventListener('change', e => {
      app.begin();
      G.find(app.model, id).node.off = e.target.checked;
      app.changed();
    });
    const doSplit = (axis, parts) => {
      app.begin();
      const kids = G.splitLeaf(app.model, id, axis, null, parts);
      if (!kids) { app.discard(); toast(t('leaf.cantSplit', { n: parts })); return; }
      app.sel = { kind: 'leaf', id: kids[0].id };
      app.changed();
    };
    $('#iSplitX').addEventListener('click', () => doSplit('x', 2));
    $('#iSplitY').addEventListener('click', () => doSplit('y', 2));
    const parts = () => G.clamp(Math.round(+$('#iParts').value) || 2, 2, 20);
    $('#iSplitNX').addEventListener('click', () => doSplit('x', parts()));
    $('#iSplitNY').addEventListener('click', () => doSplit('y', parts()));
    $('#iMerge').addEventListener('click', () => deleteSelection());
  }

  function zoneHTML(i) {
    return `<div class="card">
      <div class="insp-title"><div class="swatch zone">✕</div><div><h3>${t('zone.title', { n: i + 1 })}</h3><div class="insp-sub">${t('zone.sub')}</div></div></div>
      <div class="fields two">
        <label class="field"><span class="lbl scrub" data-target="iZx">${t('zone.x')}</span><input type="number" id="iZx" step="0.5" min="0" max="2000"><span class="unit">mm</span></label>
        <label class="field"><span class="lbl scrub" data-target="iZy">${t('zone.y')}</span><input type="number" id="iZy" step="0.5" min="0" max="2000"><span class="unit">mm</span></label>
        <label class="field"><span class="lbl scrub" data-target="iZw">${t('drawer.w')}</span><input type="number" id="iZw" step="0.5" min="1" max="2000"><span class="unit">mm</span></label>
        <label class="field"><span class="lbl scrub" data-target="iZd">${t('drawer.d')}</span><input type="number" id="iZd" step="0.5" min="1" max="2000"><span class="unit">mm</span></label>
      </div>
      <p class="note">${t('zone.note', { g: fmt(app.model.params.wallGap) })}</p>
      <div class="actions"><button class="danger" id="iZdel">${t('zone.del')}</button></div>
    </div>`;
  }

  function bindZone(i) {
    const z = () => app.model.zones[i];
    const W = () => app.model.drawer.w, D = () => app.model.drawer.d;
    bindNum('iZx', () => z().x, v => { z().x = G.clamp(v, 0, W() - z().w); });
    bindNum('iZy', () => z().y, v => { z().y = G.clamp(v, 0, D() - z().d); });
    bindNum('iZw', () => z().w, v => { z().w = G.clamp(v, 1, W() - z().x); });
    bindNum('iZd', () => z().d, v => { z().d = G.clamp(v, 1, D() - z().y); });
    $('#iZdel').addEventListener('click', () => deleteSelection());
  }

  function dividerHTML(s) {
    const lay = app.res.layout, r = lay.rects.get(s.parentId);
    const P = r.node;
    const a = lay.rects.get(P.kids[s.i].id), b = lay.rects.get(P.kids[s.i + 1].id);
    const ax = P.axis === 'x';
    return `<div class="card">
      <div class="insp-title"><div class="swatch" style="background:#fff1e6;color:var(--accent-ink)">${ax ? '|' : '—'}</div><div><h3>${t(ax ? 'div.v' : 'div.h')}</h3><div class="insp-sub">${t('div.sub')}</div></div></div>
      <div class="fields two">
        <label class="field"><span class="lbl scrub" data-target="iDa">${t(ax ? 'div.left' : 'div.front')}</span><input type="number" id="iDa" step="0.5" min="${G.MIN}" max="2000"><span class="unit">mm</span></label>
        <label class="field"><span class="lbl scrub" data-target="iDb">${t(ax ? 'div.right' : 'div.back')}</span><input type="number" id="iDb" step="0.5" min="${G.MIN}" max="2000"><span class="unit">mm</span></label>
      </div>
      <div class="actions">
        <button id="iDeq">${t('div.equal')}</button>
        <button class="danger" id="iDrm">${t('div.remove')}</button>
      </div>
      <p class="note">${t('div.note')}</p>
    </div>`;
    void a; void b;
  }

  function bindDivider(s) {
    const sizes = () => {
      const lay = app.res.layout, r = lay.rects.get(s.parentId), P = r.node;
      const a = lay.rects.get(P.kids[s.i].id), b = lay.rects.get(P.kids[s.i + 1].id);
      return P.axis === 'x' ? [a.w, b.w, a.x] : [a.d, b.d, a.y];
    };
    const setA = v => { const [, , start] = sizes(); G.moveDivider(app.model, s.parentId, s.i, start + v); };
    const setB = v => { const [a, b, start] = sizes(); G.moveDivider(app.model, s.parentId, s.i, start + a + b - v); };
    bindNum('iDa', () => sizes()[0], setA);
    bindNum('iDb', () => sizes()[1], setB);
    $('#iDeq').addEventListener('click', () => {
      const [a, b] = sizes();
      app.begin();
      setA((a + b) / 2);
      app.changed();
    });
    $('#iDrm').addEventListener('click', () => deleteSelection());
  }

  /* ---------- actions ---------- */

  function deleteSelection() {
    const s = app.sel;
    if (!s) return;
    if (s.kind === 'zone') {
      app.begin();
      app.model.zones.splice(s.index, 1);
      app.sel = null;
      app.changed();
    } else if (s.kind === 'divider') {
      app.begin();
      const M = G.removeDivider(app.model, s.parentId, s.i);
      app.sel = M && !M.kids ? { kind: 'leaf', id: M.id } : null;
      app.changed();
    } else if (s.kind === 'leaf') {
      const r = app.res.layout.rects.get(s.id);
      if (!r || !r.parent) return;
      const P = r.parent, k = P.kids.indexOf(r.node);
      app.begin();
      const M = G.removeDivider(app.model, P.id, k < P.kids.length - 1 ? k : k - 1);
      app.sel = M && !M.kids ? { kind: 'leaf', id: M.id } : null;
      app.changed();
    }
  }

  function splitSelected(axis) {
    const s = app.sel;
    if (!s || s.kind !== 'leaf') { toast(t('sel.first')); return; }
    app.begin();
    const kids = G.splitLeaf(app.model, s.id, axis, null, 2);
    if (!kids) { app.discard(); toast(t('sel.tooSmall')); return; }
    app.sel = { kind: 'leaf', id: kids[0].id };
    app.changed();
  }

  /* ---------- status bar ---------- */

  function renderStatus() {
    const res = app.res, P = res.derived;
    const g = Math.round(gramsOf(res.volume));
    const over = res.types.filter(t => !t.fits).reduce((s, t) => s + t.bins.length, 0);
    const probs = res.problems.filter(p => p.error !== 'covered').length;
    const nt = res.types.length;
    let html = `<span>${t(res.bins.length === 1 ? 'st.bin1' : 'st.bins', { n: res.bins.length })}</span><span>${t(nt === 1 ? 'st.type1' : 'st.typeN', { n: nt })}</span>` +
      `<span>${t('st.grams', { g })}</span><span>${t('st.walls', { t: fx2(P.t), f: fx2(P.floorT) })}</span>`;
    if (over) html += `<span class="warn">${t(over > 1 ? 'st.overN' : 'st.over1', { n: over })}</span>`;
    if (probs) html += `<span class="warn">${t(probs > 1 ? 'st.probN' : 'st.prob1', { n: probs })}</span>`;
    $('#status').innerHTML = html;
    $('#btnExport').disabled = !res.bins.length;
  }

  /* ---------- dialogs ---------- */

  function renderModelList() {
    const list = loadModels();
    const el = $('#modelList');
    if (!list.length) {
      el.innerHTML = `<p class="note">${t('models.none')}</p>`;
      return;
    }
    const df = new Intl.DateTimeFormat(G.lang() === 'pt' ? 'pt-PT' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
    el.innerHTML = list.map(m => `
      <div class="model-item ${m.id === app.storageId ? 'current' : ''}" data-id="${esc(m.id)}">
        ${m.thumb ? `<img src="${m.thumb}" alt="">` : '<img alt="">'}
        <div><div class="mi-name">${esc(m.name)}</div>
          <div class="mi-meta">${esc(m.dims || '')} · ${t('models.meta', { n: m.bins || 0, m: m.types || 0 })}</div>
          <div class="mi-meta">${df.format(new Date(m.updated))} · #${G.shortHash(m.code)}</div></div>
        <div class="mi-actions">
          <button data-act="open" class="soft">${t('models.open')}</button>
          <button data-act="dup">${t('models.dup')}</button>
          <button data-act="ren">${t('models.ren')}</button>
          <button data-act="del" class="danger">${t('models.del')}</button>
        </div>
      </div>`).join('');
  }

  async function onModelAction(act, id) {
    const list = loadModels();
    const m = list.find(x => x.id === id);
    if (!m) return;
    if (act === 'open') {
      if (isDirty() && app.storageId !== id && !confirm(t('models.confirmOpen'))) return;
      try {
        const model = await G.decode(m.code);
        model.name = m.name;
        loadModel(model, m.id, await G.encode(model));
        $('#dlgModels').close();
      } catch (e) { toast(t('models.openFail', { e: e.message })); }
    } else if (act === 'dup') {
      const copy = Object.assign({}, m, { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: m.name + t('save.copySuffix'), updated: new Date().toISOString() });
      list.unshift(copy);
      storeModels(list);
      renderModelList();
    } else if (act === 'ren') {
      const name = prompt(t('models.renPrompt'), m.name);
      if (!name) return;
      m.name = name.trim();
      try {
        const model = await G.decode(m.code);
        model.name = m.name;
        m.code = await G.encode(model);
        if (app.storageId === id) {
          app.model.name = m.name;
          app.lastSavedCode = m.code;
          $('#modelName').value = m.name;
          persist();
        }
      } catch (e) { /* keep the old code */ }
      storeModels(list);
      renderModelList();
    } else if (act === 'del') {
      if (!confirm(t('models.confirmDel', { name: m.name }))) return;
      storeModels(list.filter(x => x.id !== id));
      if (app.storageId === id) { app.storageId = null; app.lastSavedCode = null; updateSavedState(); }
      renderModelList();
    }
  }

  async function openShare() {
    await persist();
    $('#shareCode').value = app.code;
    $('#shareId').textContent = '#' + G.shortHash(app.code);
    $('#shareLink').value = location.href.split('#')[0] + '#m=' + app.code;
    $('#dlgShare').showModal();
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(t('share.copied'));
  }

  function openExport() {
    const res = app.res;
    const g = Math.round(gramsOf(res.volume));
    const over = res.types.filter(t => !t.fits);
    const probs = res.problems.filter(p => p.error !== 'covered');
    $('#exportSummary').innerHTML = `
      <p>${t('exp.summary', { n: res.bins.length, m: res.types.length, g })}</p>
      ${typesCard().replace('class="card"', 'class="card" style="box-shadow:none"')}
      ${over.length ? `<div class="warnbox">${t('exp.over', { l: over.map(x => x.letter).join(', '), bx: fmt(app.model.params.bedX), by: fmt(app.model.params.bedY) })}</div>` : ''}
      ${probs.length ? `<div class="warnbox">${t('exp.probs', { n: probs.length })}</div>` : ''}`;
    const selBins = app.sel && app.sel.kind === 'leaf' ? app.res.byLeaf.get(app.sel.id) : null;
    $('#btnStlSel').disabled = !selBins;
    $('#selStlInfo').textContent = selBins ? t('exp.selInfo', { l: selBins.map(b => b.type.letter).join(' + '), w: fmt(selBins[0].type.size.w), d: fmt(selBins[0].type.size.d), h: fmt(selBins[0].type.size.h) }) : t('exp.selNone');
    $('#dlgExport').showModal();
  }

  async function doExport(kind) {
    await persist();
    const res = app.res, model = app.model, base = G.safeName(model.name);
    if (kind === 'zip') {
      G.download(base + '.zip', G.buildZip(model, res, app.code), 'application/zip');
    } else if (kind === 'all') {
      G.download(base + t('file.drawerSuffix'), G.stlBinary(res.bins.map(b => b.mesh.pos), model.name), 'model/stl');
    } else if (kind === 'sel') {
      const bins = app.sel && app.sel.kind === 'leaf' ? res.byLeaf.get(app.sel.id) : null;
      if (!bins) return;
      const x0 = Math.min(...bins.map(b => b.mesh.bbox.x0)), y0 = Math.min(...bins.map(b => b.mesh.bbox.y0));
      G.download(`${base}_${G.typeFileName(bins[0].type)}`,
        G.stlBinary(bins.map(b => ({ pos: b.mesh.pos, dx: -x0, dy: -y0 })), bins[0].type.letter), 'model/stl');
    }
    toast(t('exp.done'));
  }

  let toastTimer = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  /* ---------- views and resizing ---------- */

  const ui = Object.assign({ view: window.innerWidth < 600 ? '2d' : 'both', split: 0.5 }, (() => { try { return JSON.parse(localStorage.getItem(LS_UI)) || {}; } catch (e) { return {}; } })());
  function saveUI() { try { localStorage.setItem(LS_UI, JSON.stringify(ui)); } catch (e) { /* */ } }

  function layoutPanes() {
    const panes = $('#panes');
    const r = panes.getBoundingClientRect();
    panes.classList.remove('both', 'only2d', 'only3d', 'horizontal', 'vertical');
    if (ui.view === '2d') panes.classList.add('only2d');
    else if (ui.view === '3d') panes.classList.add('only3d');
    else {
      panes.classList.add('both', r.width > r.height * 1.15 ? 'horizontal' : 'vertical');
      const f = G.clamp(ui.split, 0.15, 0.85);
      panes.style.setProperty('--split', `minmax(0, ${f / (1 - f)}fr)`);
    }
    $$('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.view === ui.view));
  }

  function setupPanes() {
    const ro = new ResizeObserver(entries => {
      for (const e of entries) {
        const w = Math.floor(e.contentRect.width), h = Math.floor(e.contentRect.height);
        if (w < 2 || h < 2) continue;
        if (e.target.classList.contains('pane2d')) editor.resize(w, h);
        else if (e.target.classList.contains('pane3d') && view3d && !view3d.failed) view3d.resize(w, h);
        else if (e.target.id === 'panes') layoutPanes();
      }
    });
    ro.observe($('.pane2d'));
    ro.observe($('.pane3d'));
    ro.observe($('#panes'));
    $$('#viewSeg button').forEach(b => b.addEventListener('click', () => {
      ui.view = b.dataset.view;
      saveUI();
      layoutPanes();
    }));
    const sp = $('#splitter');
    sp.addEventListener('pointerdown', e => {
      sp.setPointerCapture(e.pointerId);
      sp.classList.add('drag');
      const move = ev => {
        const r = $('#panes').getBoundingClientRect();
        const horiz = $('#panes').classList.contains('horizontal');
        ui.split = horiz ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
        layoutPanes();
      };
      const up = () => {
        sp.classList.remove('drag');
        sp.removeEventListener('pointermove', move);
        sp.removeEventListener('pointerup', up);
        saveUI();
      };
      sp.addEventListener('pointermove', move);
      sp.addEventListener('pointerup', up);
    });
    layoutPanes();
  }

  function setupToolbar() {
    $$('[data-tool]').forEach(b => b.addEventListener('click', () => editor.setTool(b.dataset.tool)));
    $$('[data-axis]').forEach(b => b.addEventListener('click', () => {
      editor.splitAxis = b.dataset.axis;
      $$('[data-axis]').forEach(x => x.classList.toggle('on', x === b));
      if (editor.tool !== 'split') editor.setTool('split');
    }));
    $('#btnFit').addEventListener('click', () => {
      editor.fit();
      if (view3d && !view3d.failed) view3d.fit(app.model);
    });
    $('#btn3dReset').addEventListener('click', () => view3d && view3d.fit(app.model));
    $('#chkWalls').addEventListener('change', e => { view3d.showWalls = e.target.checked; view3d.requestRender(); });
    $('#chkExplode').addEventListener('change', e => { view3d.explode = e.target.checked ? 1 : 0; view3d.requestRender(); });
    $('#btnUndo').addEventListener('click', undo);
    $('#btnRedo').addEventListener('click', redo);
    $('#btnNew').addEventListener('click', () => {
      if (isDirty() && !confirm(t('models.confirmNew'))) return;
      const keep = app.model;
      const m = G.newModel(keep.preset && keep.preset !== 'custom' ? keep.preset : 'alex5');
      if (keep.preset === 'custom') m.drawer = Object.assign({}, keep.drawer);
      m.params = Object.assign({}, keep.params);
      m.preset = keep.preset;
      loadModel(m, null, null);
    });
    $('#btnSave').addEventListener('click', () => saveCurrent(false));
    $('#btnModels').addEventListener('click', () => { renderModelList(); $('#dlgModels').showModal(); });
    $('#modelList').addEventListener('click', e => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      onModelAction(b.dataset.act, b.closest('.model-item').dataset.id);
    });
    $('#btnImport').addEventListener('click', async () => {
      try {
        const model = await G.decode($('#importCode').value);
        loadModel(model, null, null);
        $('#importCode').value = '';
        $('#dlgModels').close();
        toast(t('import.ok'));
      } catch (e) { toast(t('import.bad')); }
    });
    $('#modelId').addEventListener('click', openShare);
    $('#btnCopyCode').addEventListener('click', () => copy($('#shareCode').value));
    $('#btnCopyLink').addEventListener('click', () => copy($('#shareLink').value));
    $('#btnExport').addEventListener('click', openExport);
    $('#btnZip').addEventListener('click', () => doExport('zip'));
    $('#btnStlAll').addEventListener('click', () => doExport('all'));
    $('#btnStlSel').addEventListener('click', () => doExport('sel'));
    $('#linkHelp').addEventListener('click', e => { e.preventDefault(); $('#dlgHelp').showModal(); });
    // close dialogs when clicking outside
    $$('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
  }

  app.onTool = t => {
    $$('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
    $('#axisSeg').hidden = t !== 'split';
    const h = $('#hint2d');
    h.innerHTML = G.t('hint.' + t);
    h.classList.remove('fade');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => h.classList.add('fade'), 9000);
  };
  let hintTimer = 0;
  app.onLeafDblClick = () => { const el = $('#iW:not([disabled])') || $('#iD'); if (el) { el.focus(); el.select(); } };

  function setupKeys() {
    document.addEventListener('keydown', e => {
      const tag = (e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveCurrent(false); return; }
      if (typing || mod || document.querySelector('dialog[open]')) return;
      const k = e.key.toLowerCase();
      if (k === 's') editor.setTool('select');
      else if (k === 'd') editor.setTool('split');
      else if (k === 'z') editor.setTool('zone');
      else if (k === 'v') splitSelected('x');
      else if (k === 'h') splitSelected('y');
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSelection(); }
      else if (k === 'escape') { editor.setTool('select'); app.select(null); }
      else if (k === ' ') { e.preventDefault(); editor.space = true; editor.cv.style.cursor = 'grab'; }
      else if (k === 'shift' && editor.tool === 'split') editor.draw();
    });
    document.addEventListener('keyup', e => {
      if (e.key === ' ') { editor.space = false; editor.cv.style.cursor = ''; }
    });
    window.addEventListener('beforeunload', e => {
      if (isDirty() && app.storageId) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  /* ---------- startup ---------- */

  let editor, view3d;

  /* ---------- language ---------- */

  function fillSelects() {
    const sel = $('#preset');
    sel.innerHTML = G.PRESETS.map(p => `<option value="${p.id}">${esc(t('preset.' + p.id))}</option>`).join('');
    $('#pWalls').innerHTML = [2, 3, 4, 5].map(n => `<option value="${n}">${t('print.lines', { n })}${n === 3 ? ' ★' : ''}</option>`).join('');
  }

  function applyLang() {
    G.applyI18n();
    $('#shareNote').innerHTML = t('share.note');
    $('#lang').value = G.lang();
  }

  function setLanguage(l) {
    // default names follow the language
    const defaults = ['model.demo', 'model.new', 'save.untitled'];
    const k = defaults.find(x => G.t(x) === app.model.name);
    G.setLang(l);
    if (k) { app.model.name = G.t(k); $('#modelName').value = app.model.name; }
    try { localStorage.setItem(LS_LANG, G.lang()); } catch (e) { /* */ }
    applyLang();
    fillSelects();
    app.onTool(editor.tool);
    lastInspectorKey = '';
    renderInspector();
    app.changed({ live: true });
    updateSavedState();
    if ($('#dlgModels').open) renderModelList();
  }

  function initialLang() {
    try { const s = localStorage.getItem(LS_LANG); if (s) return s; } catch (e) { /* */ }
    return 'en';
  }

  async function start() {
    G.setLang(initialLang());
    applyLang();
    $('#lang').addEventListener('change', e => setLanguage(e.target.value));
    editor = new G.Editor2D($('#cv2d'), app);
    try {
      view3d = new G.View3D($('#cv3d'), {
        onPick: bin => app.select(bin ? { kind: 'leaf', id: bin.leafId } : null),
        onReset: () => view3d.fit(app.model)
      });
    } catch (e) { console.error(e); view3d = null; }
    if (!view3d || view3d.failed) $('#noGL').hidden = false;

    // initial model: link > last work > example
    let model = null, sid = null, savedCode = null;
    const hm = location.hash.match(/m=(GV[01]\.[A-Za-z0-9_-]+)/);
    if (hm) {
      try { model = await G.decode(hm[1]); } catch (e) { toast(t('import.badLink')); }
    }
    if (!model) {
      try {
        const cur = JSON.parse(localStorage.getItem(LS_CURRENT));
        if (cur && cur.code) {
          model = await G.decode(cur.code);
          sid = cur.sid || null;
          const saved = sid && loadModels().find(x => x.id === sid);
          if (saved) savedCode = saved.code; else sid = null;
        }
      } catch (e) { model = null; }
    }
    if (hm && model) {
      const saved = loadModels().find(x => x.code === hm[1]);
      if (saved) { sid = saved.id; savedCode = saved.code; }
    }
    if (!model) model = demoModel();
    app.model = model;
    app.storageId = sid;
    app.lastSavedCode = savedCode;
    $('#modelName').value = model.name;
    recompute();

    setupLeftPanel();
    setupScrub();
    setupToolbar();
    setupKeys();
    setupPanes();
    editor.setTool('select');
    app.changed();
    window.addEventListener('hashchange', async () => {
      const m = location.hash.match(/m=(GV[01]\.[A-Za-z0-9_-]+)/);
      if (m && m[1] !== app.code) {
        try { loadModel(await G.decode(m[1]), null, null); } catch (e) { toast(t('import.bad')); }
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
