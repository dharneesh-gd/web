/*
 * Fine Graphics - T-shirt designer.
 * Each side (front, back) holds layers: images (ours or uploaded) and text art.
 * Price per side = print area of everything on that side × the shop's rate.
 */
(function () {
  'use strict';

  var S = window.FGShirt, T = window.FGText;
  var params = new URLSearchParams(location.search);
  var MAX_W = S.PRINT.wCm, MAX_H = S.PRINT.hCm, MIN_CM = 3, GST = 0.18, MAX_LAYERS = 6, PRINT_PX_PER_CM = 60;
  var RATE = 10, DELIVERY = [4, 7];
  var OTHER = { front: 'back', back: 'front' };
  var TEXT_COLORS = ['#ffffff', '#1c1730', '#ffd24a', '#e23d5c', '#1fb5a8', '#3d5afe', '#ff7a1a', '#2e7d32'];

  var layers = { front: [], back: [] };
  var selected = { front: null, back: null };   // layer uid per side
  var state = { color: 'black', side: 'front', view: 'front', type: 'round-neck', size: 'M', qty: 1 };
  var uidSeq = 0;

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), shirt3d = $('shirt3d');

  function money(n) { return window.FG ? FG.money(n) : '₹' + Math.round(n); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function midTrunc(s, n) { s = String(s || ''); return s.length <= n ? s : s.slice(0, Math.ceil(n * 0.6)) + '…' + s.slice(-Math.floor(n * 0.4)); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function hcm(L) { return L.wcm * L.aspect; }
  function maxWidth(L) { return Math.min(MAX_W, MAX_H / L.aspect); }
  function sel() { var id = selected[state.side]; return layers[state.side].find(function (L) { return L.uid === id; }) || null; }

  // ---------------- size and price of a side ----------------
  // The smallest straight box (in cm) that holds every layer on the side, turned layers included.
  function sideBox(side) {
    var list = layers[side];
    if (!list.length) return null;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    list.forEach(function (L) {
      var cx = L.cx / 100 * MAX_W, cy = L.cy / 100 * MAX_H, w = L.wcm / 2, h = hcm(L) / 2;
      var a = L.rot * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
      var ex = w * c + h * s, ey = w * s + h * c;
      x0 = Math.min(x0, cx - ex); x1 = Math.max(x1, cx + ex); y0 = Math.min(y0, cy - ey); y1 = Math.max(y1, cy + ey);
    });
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(MAX_W, x1); y1 = Math.min(MAX_H, y1);
    return { x: x0, y: y0, w: Math.max(1, Math.round(x1 - x0)), h: Math.max(1, Math.round(y1 - y0)), rw: x1 - x0, rh: y1 - y0 };
  }
  function sidePrice(side) { var b = sideBox(side); return b ? b.w * b.h * RATE : 0; }

  // ---------------- drawing the shirt ----------------
  function drawFaces() {
    ['front', 'back'].forEach(function (side) {
      var face = side === 'front' ? $('faceFront') : $('faceBack');
      var opts = { fit: 'male', type: state.type, side: side };
      face.innerHTML = S.baseSVG(opts) + '<div class="print-area"><div class="guide"></div></div>' + S.shadeSVG(opts);
      var area = face.querySelector('.print-area');
      layers[side].forEach(function (L) { area.appendChild(buildLayerEl(side, L)); });
      if (!layers[side].length) {
        var empty = el('div', 'empty-print', side === state.side ? 'Add a design or text' : '');
        area.appendChild(empty);
      }
    });
    stage.style.setProperty('--shirt', S.colorHex(state.color));
    stage.classList.toggle('light-shirt', S.isLight(state.color));
  }

  function buildLayerEl(side, L) {
    var e = el('div', 'print');
    e.tabIndex = 0;
    e.dataset.uid = L.uid;
    e.setAttribute('role', 'img');
    e.setAttribute('aria-label', (L.kind === 'text' ? 'Text: ' + L.text.text : L.name) + '. Arrow keys move it, plus and minus resize it.');
    var vis = L.kind === 'text' ? L.canvas : L.img;
    if (vis) { vis.className = 'print-vis'; e.appendChild(vis); }
    e.insertAdjacentHTML('beforeend', '<span class="outline"></span><span class="handle resize" title="Drag to resize"></span>' +
      '<span class="handle rotate" title="Drag to turn"></span><span class="size-tag"></span>');
    L.el = e;
    attachEvents(e, side, L);
    position(L);
    return e;
  }

  function position(L) {
    var e = L.el;
    if (!e) return;
    e.style.left = L.cx + '%';
    e.style.top = L.cy + '%';
    e.style.width = (L.wcm / MAX_W * 100) + '%';
    e.style.height = (hcm(L) / MAX_H * 100) + '%';
    e.style.transform = 'translate(-50%, -50%) rotate(' + L.rot + 'deg)';
    e.classList.toggle('selected', selected[sideOf(L)] === L.uid);
    e.querySelector('.size-tag').textContent = Math.round(L.wcm) + ' × ' + Math.round(hcm(L)) + ' cm';
  }
  function sideOf(L) { return layers.front.indexOf(L) >= 0 ? 'front' : 'back'; }

  function clamp(L) {
    L.wcm = Math.max(MIN_CM, Math.min(maxWidth(L), L.wcm));
    var hw = L.wcm / MAX_W * 50, hh = hcm(L) / MAX_H * 50;
    L.cx = Math.round(Math.min(100 - hw, Math.max(hw, L.cx)) * 10) / 10;
    L.cy = Math.round(Math.min(100 - hh, Math.max(hh, L.cy)) * 10) / 10;
  }

  function changed(L) {
    if (L) { clamp(L); position(L); }
    renderPanel();
    updatePrice();
  }

  // ---------------- text layers ----------------
  function drawText(L) {
    var canvas = T.render(L.text, 900);
    canvas.className = 'print-vis';
    if (L.canvas && L.canvas.parentNode) L.canvas.parentNode.replaceChild(canvas, L.canvas);
    L.canvas = canvas;
    L.aspect = canvas.height / canvas.width;
  }
  function addText(side, preset) {
    if (layers[side].length >= MAX_LAYERS) { showMsg('A side can hold up to ' + MAX_LAYERS + ' items.', false); return null; }
    var light = S.isLight(state.color);
    var t = T.clean(Object.assign({}, T.DEFAULT, { color: light ? '#1c1730' : '#ffffff', outlineColor: light ? '#ffffff' : '#1c1730' }, preset && preset.text));
    var L = { uid: ++uidSeq, kind: 'text', name: 'Text', text: t, rot: preset && preset.rot || 0,
              wcm: preset && preset.wcm || 18, cx: preset && preset.cx || 50, cy: preset && preset.cy || (side === 'back' ? 30 : 30) };
    drawText(L);
    layers[side].push(L);
    clamp(L);
    selected[side] = L.uid;
    return L;
  }
  function editText(patch) {
    var L = sel();
    if (!L || L.kind !== 'text') return;
    var keepCenter = { cx: L.cx, cy: L.cy };
    L.text = T.clean(Object.assign({}, L.text, patch));
    T.ensureFont(L.text.font).then(function () {
      drawText(L);
      L.cx = keepCenter.cx; L.cy = keepCenter.cy;
      changed(L);
      renderTextEditor();
    });
  }

  // ---------------- image layers ----------------
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.decoding = 'async';
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = src;
    });
  }
  async function addImage(side, info, attempt) {
    if (layers[side].length >= MAX_LAYERS) { showMsg('A side can hold up to ' + MAX_LAYERS + ' items.', false); return null; }
    attempt = attempt || 0;
    if (info.kind === 'catalog') stageStatus('Loading design…');
    try {
      var img = await loadImage(info.src);
      stageStatus('');
      var L = { uid: ++uidSeq, kind: info.kind, id: info.id || null, name: info.name, src: info.src, img: img,
                aspect: (img.naturalHeight / img.naturalWidth) || 1, rot: info.rot || 0,
                cx: info.cx != null ? info.cx : 50, cy: info.cy != null ? info.cy : (side === 'back' ? 40 : 36) };
      L.wcm = info.wcm || Math.min(side === 'back' ? 26 : 20, maxWidth(L));
      layers[side].push(L);
      clamp(L);
      selected[side] = L.uid;
      return L;
    } catch (e) {
      if (info.kind === 'catalog' && attempt < 2) {
        await new Promise(function (r) { setTimeout(r, 1200 * (attempt + 1)); });
        return addImage(side, Object.assign({}, info, { src: info.src.split('#')[0] + '#r' + (attempt + 1) }), attempt + 1);
      }
      if (info.kind === 'catalog') stageStatus("Design didn't load", function () { addImage(side, info).then(after(side)); });
      else showMsg("That image couldn't be opened. Please try another file.", false);
      return null;
    }
  }
  function after(side) {
    return function (L) {
      if (!L) return;
      state.side = side;
      drawFaces();
      changed(L);
      if (state.view !== side) setView(side);
      $('resultMsg').hidden = true;
    };
  }

  function removeLayer(side, L) {
    layers[side] = layers[side].filter(function (x) { return x !== L; });
    if (selected[side] === L.uid) selected[side] = layers[side].length ? layers[side][layers[side].length - 1].uid : null;
    drawFaces(); renderPanel(); updatePrice();
  }

  // ---------------- side panel ----------------
  function renderPanel() {
    var side = state.side, list = layers[side], L = sel();
    $('tabFront').setAttribute('aria-selected', side === 'front');
    $('tabBack').setAttribute('aria-selected', side === 'back');
    ['front', 'back'].forEach(function (s) {
      var b = sideBox(s), e = $(s === 'front' ? 'stateFront' : 'stateBack');
      e.textContent = b ? b.w + '×' + b.h + ' cm' : (s === 'back' ? 'Optional' : 'Empty');
      e.classList.toggle('on', !!b);
    });
    // layer list
    var box = $('layerList');
    box.textContent = '';
    list.forEach(function (x) {
      var row = el('div', 'layer-row' + (x.uid === selected[side] ? ' on' : ''));
      var pick = el('button', 'layer-pick');
      pick.type = 'button';
      pick.setAttribute('aria-pressed', String(x.uid === selected[side]));
      var thumb = el('span', 'layer-thumb' + (x.kind === 'text' ? ' is-text' : ''));
      if (x.kind === 'text') thumb.textContent = 'Aa';
      else { var im = el('img'); im.src = x.src; im.alt = ''; thumb.appendChild(im); }
      var nm = el('span', 'layer-name', x.kind === 'text' ? (x.text.text || 'Text') : midTrunc(x.name, 22));
      nm.title = x.kind === 'text' ? x.text.text : x.name;
      pick.appendChild(thumb); pick.appendChild(nm);
      pick.addEventListener('click', function () { selected[side] = x.uid; drawFaces(); renderPanel(); });
      var del = el('button', 'icon-x');
      del.type = 'button';
      del.setAttribute('aria-label', 'Remove ' + nm.textContent);
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>';
      del.addEventListener('click', function () { removeLayer(side, x); });
      row.appendChild(pick); row.appendChild(del);
      box.appendChild(row);
    });
    box.hidden = !list.length;
    $('addHint').hidden = list.length > 0;
    $('templates').hidden = layers.front.length + layers.back.length > 0;
    // editor for the selected layer
    $('layerEditor').hidden = !L;
    $('textEditor').hidden = !L || L.kind !== 'text';
    if (L) {
      $('widthRange').max = Math.floor(maxWidth(L) * 2) / 2;
      $('widthRange').value = L.wcm;
      $('widthOut').textContent = Math.round(L.wcm) + ' cm';
      $('rotateRange').value = L.rot;
      $('rotateOut').textContent = L.rot + '°';
      if (L.kind === 'text') renderTextEditor();
    }
  }

  function renderTextEditor() {
    var L = sel();
    if (!L || L.kind !== 'text') return;
    var t = L.text;
    if (document.activeElement !== $('txtInput')) $('txtInput').value = t.text;
    if (document.activeElement !== $('txtCenter')) $('txtCenter').value = t.center;
    $('centerRow').hidden = t.style !== 'badge';
    $('bendRow').hidden = t.style !== 'arcUp' && t.style !== 'arcDown';
    $('ringRow').hidden = t.style !== 'circle' && t.style !== 'badge';
    $('txtBend').value = t.bend;
    $('txtSpacing').value = t.spacing;
    $('txtRing').checked = !!t.ring;
    $('txtShadow').checked = !!t.shadow;
    mark('#txtStyles button', function (b) { return b.dataset.v === t.style; });
    mark('#txtFonts button', function (b) { return b.dataset.v === t.font; });
    mark('#txtColors button', function (b) { return b.dataset.v === t.color; });
    mark('#txtOutline button', function (b) { return Number(b.dataset.v) === t.outline; });
    $('txtColorCustom').value = t.color;
    $('txtOutlineColor').value = t.outlineColor;
    $('outlineColorWrap').hidden = !t.outline;
  }
  function mark(selector, fn) { document.querySelectorAll(selector).forEach(function (b) { b.setAttribute('aria-pressed', String(fn(b))); }); }

  function selectSide(side) {
    state.side = side;
    drawFaces();
    renderPanel();
    if (state.view !== side) setView(side);
  }
  $('tabFront').addEventListener('click', function () { selectSide('front'); });
  $('tabBack').addEventListener('click', function () { selectSide('back'); });

  // ---------------- 3D view ----------------
  var baseAngle = 0, tilt = { x: 0, y: 0 }, editing = false, editTimer = null, anim = null;
  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Only the side facing you is drawn (some phones get the 3D "hidden back" wrong).
  function showFaces(angle) {
    var a = ((angle % 360) + 360) % 360, frontOn = a < 90 || a > 270;
    $('faceFront').style.visibility = frontOn ? 'visible' : 'hidden';
    $('faceBack').style.visibility = frontOn ? 'hidden' : 'visible';
  }
  function applyTransform(angle) {
    var y = angle == null ? baseAngle + tilt.y : angle;
    shirt3d.style.transform = 'rotateY(' + y + 'deg) rotateX(' + tilt.x + 'deg)';
    showFaces(y);
  }
  function animateAngle(from, to, ms, done) {
    if (anim) cancelAnimationFrame(anim);
    if (reduceMotion || ms <= 0) { anim = null; applyTransform(); if (done) done(); return; }
    var t0 = performance.now();
    shirt3d.classList.add('animating');
    function step(now) {
      var k = Math.min(1, (now - t0) / ms);
      var e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      applyTransform(from + (to - from) * e);
      if (k < 1) { anim = requestAnimationFrame(step); return; }
      anim = null;
      shirt3d.classList.remove('animating');
      applyTransform();
      if (done) done();
    }
    anim = requestAnimationFrame(step);
  }
  function setView(view) {
    var from = baseAngle + tilt.y;
    state.view = view;
    baseAngle = view === 'back' ? 180 : 0;
    tilt = { x: 0, y: 0 };
    animateAngle(from, baseAngle, 700);
    $('viewFront').setAttribute('aria-pressed', view === 'front');
    $('viewBack').setAttribute('aria-pressed', view === 'back');
  }
  function startEditing() { editing = true; stage.classList.add('editing'); tilt = { x: 0, y: 0 }; applyTransform(); clearTimeout(editTimer); }
  function stopEditingSoon() { clearTimeout(editTimer); editTimer = setTimeout(function () { editing = false; stage.classList.remove('editing'); }, 1400); }

  var swipe = null;
  stage.addEventListener('pointermove', function (e) {
    if (editing || swipe || anim || e.pointerType !== 'mouse') return;
    var r = stage.getBoundingClientRect();
    tilt = { x: -((e.clientY - r.top) / r.height - 0.5) * 10, y: ((e.clientX - r.left) / r.width - 0.5) * 22 };
    applyTransform();
  });
  stage.addEventListener('pointerleave', function () { if (!editing && !anim) { tilt = { x: 0, y: 0 }; applyTransform(); } });
  stage.addEventListener('pointerdown', function (e) {
    if (e.target.closest('.print') || e.pointerType === 'mouse' || anim) return;
    swipe = { x: e.clientX, id: e.pointerId };
  });
  window.addEventListener('pointermove', function (e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    tilt = { x: 0, y: Math.max(-40, Math.min(40, (e.clientX - swipe.x) / 3)) };
    applyTransform();
  });
  window.addEventListener('pointerup', function (e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    if (Math.abs(tilt.y) > 32) setView(state.view === 'front' ? 'back' : 'front');
    else { tilt = { x: 0, y: 0 }; applyTransform(); }
    swipe = null;
  });
  $('spinBtn').addEventListener('click', function () {
    if (anim) return;
    tilt = { x: 0, y: 0 };
    animateAngle(baseAngle, baseAngle + 360, 2200);
  });
  $('viewFront').addEventListener('click', function () { setView('front'); });
  $('viewBack').addEventListener('click', function () { setView('back'); });

  // ---------------- drag, resize, turn ----------------
  function attachEvents(e, side, L) {
    var mode = null, start = null;
    e.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      var reselect = state.side !== side || selected[side] !== L.uid;
      state.side = side;
      selected[side] = L.uid;
      if (reselect) { layers[side].forEach(position); renderPanel(); }
      startEditing();
      var area = e.parentElement.getBoundingClientRect();
      var handle = ev.target.classList.contains('handle') ? ev.target : null;
      mode = handle ? (handle.classList.contains('resize') ? 'resize' : 'rotate') : 'move';
      start = { x: ev.clientX, y: ev.clientY, cx: L.cx, cy: L.cy, w: L.wcm, area: area };
      e.classList.add('dragging');
      e.setPointerCapture(ev.pointerId);
    });
    e.addEventListener('pointermove', function (ev) {
      if (!mode) return;
      var a = start.area;
      if (mode === 'move') {
        L.cx = start.cx + (ev.clientX - start.x) / a.width * 100;
        L.cy = start.cy + (ev.clientY - start.y) / a.height * 100;
      } else if (mode === 'resize') {
        L.wcm = start.w + (ev.clientX - start.x) / a.width * MAX_W * 2;
      } else {
        var cx = a.left + a.width * L.cx / 100, cy = a.top + a.height * L.cy / 100;
        var deg = Math.round(Math.atan2(ev.clientX - cx, cy - ev.clientY) * 180 / Math.PI);
        L.rot = Math.abs(deg) < 4 ? 0 : Math.max(-180, Math.min(180, deg));
      }
      clamp(L); position(L); updatePrice(); renderSideStates();
    });
    function end() { if (mode) { mode = null; e.classList.remove('dragging'); stopEditingSoon(); renderPanel(); } }
    e.addEventListener('pointerup', end);
    e.addEventListener('pointercancel', end);
    e.addEventListener('keydown', function (ev) {
      var step = ev.shiftKey ? 5 : 1, used = true;
      if (ev.key === 'ArrowLeft') L.cx -= step;
      else if (ev.key === 'ArrowRight') L.cx += step;
      else if (ev.key === 'ArrowUp') L.cy -= step;
      else if (ev.key === 'ArrowDown') L.cy += step;
      else if (ev.key === '+' || ev.key === '=') L.wcm += 1;
      else if (ev.key === '-') L.wcm -= 1;
      else if (ev.key === 'Delete' || ev.key === 'Backspace') { removeLayer(side, L); return; }
      else used = false;
      if (used) { ev.preventDefault(); changed(L); }
    });
  }
  function renderSideStates() {
    ['front', 'back'].forEach(function (s) {
      var b = sideBox(s), e = $(s === 'front' ? 'stateFront' : 'stateBack');
      e.textContent = b ? b.w + '×' + b.h + ' cm' : (s === 'back' ? 'Optional' : 'Empty');
    });
  }

  $('widthRange').addEventListener('input', function () { var L = sel(); if (!L) return; L.wcm = parseFloat(this.value); changed(L); });
  $('rotateRange').addEventListener('input', function () { var L = sel(); if (!L) return; L.rot = parseInt(this.value, 10) || 0; changed(L); });
  $('centerBtn').addEventListener('click', function () { var L = sel(); if (!L) return; L.cx = 50; L.cy = 40; L.rot = 0; changed(L); });
  $('chestBtn').addEventListener('click', function () {
    var L = sel(); if (!L) return;
    L.rot = 0; L.wcm = 9; L.cx = state.side === 'front' ? 72 : 50; L.cy = 14; changed(L);
  });
  $('fullBtn').addEventListener('click', function () { var L = sel(); if (!L) return; L.rot = 0; L.wcm = 30; L.cx = 50; L.cy = 50; changed(L); });
  $('turn90Btn').addEventListener('click', function () {
    var L = sel(); if (!L) return;
    var next = Math.round(L.rot / 90) * 90 + 90;
    if (next > 180) next -= 360;
    L.rot = next; changed(L);
  });

  // ---------------- text editor controls ----------------
  T.STYLES.forEach(function (s) {
    var b = el('button', null, s.label); b.type = 'button'; b.dataset.v = s.id;
    b.addEventListener('click', function () { editText({ style: s.id }); });
    $('txtStyles').appendChild(b);
  });
  T.FONTS.forEach(function (f) {
    var b = el('button', 'font-chip', f.label); b.type = 'button'; b.dataset.v = f.id;
    b.style.fontFamily = '"' + f.family + '", system-ui'; b.style.fontWeight = f.weight; if (f.italic) b.style.fontStyle = 'italic';
    b.addEventListener('click', function () { editText({ font: f.id }); });
    $('txtFonts').appendChild(b);
  });
  TEXT_COLORS.forEach(function (c) {
    var b = el('button', 'swatch sm'); b.type = 'button'; b.dataset.v = c; b.style.setProperty('--sw', c);
    b.setAttribute('aria-label', 'Text colour ' + c);
    b.addEventListener('click', function () { editText({ color: c }); });
    $('txtColors').appendChild(b);
  });
  [['0', 'None'], ['1', 'Thin'], ['2', 'Thick']].forEach(function (o) {
    var b = el('button', null, o[1]); b.type = 'button'; b.dataset.v = o[0];
    b.addEventListener('click', function () { editText({ outline: Number(o[0]) }); });
    $('txtOutline').appendChild(b);
  });
  var typing;
  $('txtInput').addEventListener('input', function () { var v = this.value; clearTimeout(typing); typing = setTimeout(function () { editText({ text: v || ' ' }); }, 120); });
  $('txtCenter').addEventListener('input', function () { var v = this.value; clearTimeout(typing); typing = setTimeout(function () { editText({ center: v }); }, 120); });
  $('txtBend').addEventListener('input', function () { editText({ bend: Number(this.value) }); });
  $('txtSpacing').addEventListener('input', function () { editText({ spacing: Number(this.value) }); });
  $('txtRing').addEventListener('change', function () { editText({ ring: this.checked }); });
  $('txtShadow').addEventListener('change', function () { editText({ shadow: this.checked }); });
  $('txtColorCustom').addEventListener('input', function () { editText({ color: this.value }); });
  $('txtOutlineColor').addEventListener('input', function () { editText({ outlineColor: this.value }); });

  // ---------------- add buttons ----------------
  $('addTextBtn').addEventListener('click', function () {
    T.ensureFont('inter').then(function () {
      var L = addText(state.side);
      if (!L) return;
      drawFaces(); changed(L);
      setTimeout(function () { $('txtInput').focus(); $('txtInput').select(); }, 50);
    });
  });

  function readImage(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Please choose a PNG, JPG or WEBP image.'));
      if (file.size > 15 * 1024 * 1024) return reject(new Error('That file is too big. Please use an image under 15 MB.'));
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("Couldn't read that file.")); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error("That file doesn't look like an image.")); };
        img.onload = function () {
          var scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * scale);
          c.height = Math.round(img.naturalHeight * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var out = file.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.92) : c.toDataURL('image/png');
          if (out.length > 3600000) out = c.toDataURL('image/jpeg', 0.88);
          if (out.length > 3600000) {
            var c2 = document.createElement('canvas');
            c2.width = Math.round(c.width * 0.7); c2.height = Math.round(c.height * 0.7);
            c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
            out = c2.toDataURL('image/jpeg', 0.88);
          }
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  $('uploadInput').addEventListener('change', async function () {
    var file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    try {
      var src = await readImage(file);
      var side = state.side;
      after(side)(await addImage(side, { kind: 'upload', name: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40) || 'Your image', src: src }));
    } catch (e) {
      showMsg(escapeHTML(e.message), false);
    }
  });

  // ---------------- catalog picker ----------------
  var catalog = null;
  function getJSON(url) { return window.fgFetchJSON ? fgFetchJSON(url) : fetch(url).then(function (r) { return r.json(); }); }
  function openPicker() {
    $('picker').hidden = false;
    document.documentElement.classList.add('no-scroll');
    $('pickerTitle').textContent = 'Choose a design for the ' + state.side;
    $('pickerSearch').value = '';
    $('pickerClose').focus();
    if (!catalog) {
      getJSON('/getDesigns').then(function (res) { catalog = (res && res.designs) || []; renderPicker(''); })
        .catch(function () { $('pickerGrid').textContent = 'Could not load designs. Please try again.'; });
    } else renderPicker('');
  }
  function closePicker() { $('picker').hidden = true; document.documentElement.classList.remove('no-scroll'); }
  function renderPicker(q) {
    var grid = $('pickerGrid');
    grid.textContent = '';
    q = q.toLowerCase();
    var list = catalog.filter(function (d) {
      return d.image_url && (!q || d.name.toLowerCase().indexOf(q) >= 0 || (d.category || '').toLowerCase().indexOf(q) >= 0);
    });
    if (!list.length) { grid.appendChild(el('p', 'small muted', catalog.length ? 'No designs found.' : 'No designs yet. Upload your own or add text.')); return; }
    list.forEach(function (d) {
      var b = el('button', 'pick-card'); b.type = 'button';
      var img = el('img'); img.src = d.image_url; img.alt = ''; img.loading = 'lazy';
      b.appendChild(img); b.appendChild(el('span', null, d.name));
      b.addEventListener('click', async function () {
        closePicker();
        var side = state.side;
        after(side)(await addImage(side, { kind: 'catalog', id: d.id, name: d.name, src: d.image_url }));
      });
      grid.appendChild(b);
    });
  }
  $('pickBtn').addEventListener('click', openPicker);
  $('pickerClose').addEventListener('click', closePicker);
  $('picker').addEventListener('click', function (e) { if (e.target === $('picker')) closePicker(); });
  $('pickerSearch').addEventListener('input', function () { renderPicker(this.value); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('picker').hidden) closePicker();
    if (!$('sizeSheet').hidden) closeSheet('sizeSheet');
  });

  // ---------------- templates ----------------
  var TEMPLATES = [
    { label: 'Birthday', front: [{ text: { text: 'HAPPY BIRTHDAY', style: 'badge', center: '18', font: 'archivo' }, wcm: 22, cy: 30 }] },
    { label: 'Team jersey', front: [{ text: { text: 'TIRUPUR TITANS', style: 'arcUp', bend: 45, font: 'anton' }, wcm: 24, cy: 18 }],
      back: [{ text: { text: 'ARUN', font: 'anton', spacing: 10 }, wcm: 20, cy: 14 }, { text: { text: '10', font: 'anton' }, wcm: 18, cy: 50 }] },
    { label: 'Couple', front: [{ text: { text: 'HIS ONE & ONLY', style: 'arcUp', bend: 40, font: 'lora' }, wcm: 22, cy: 26 }] },
    { label: 'Event', front: [{ text: { text: 'FAMILY REUNION', style: 'arcUp', bend: 55, font: 'montserrat' }, wcm: 24, cy: 22 },
                              { text: { text: '2026', font: 'archivo' }, wcm: 14, cy: 42 }] },
    { label: 'Stamp', front: [{ text: { text: 'MADE IN TIRUPUR • SINCE 2026 •', style: 'circle', font: 'montserrat', spacing: 8 }, wcm: 16, cx: 70, cy: 18 }] }
  ];
  TEMPLATES.forEach(function (tp) {
    var b = el('button', 'chip', tp.label); b.type = 'button';
    b.addEventListener('click', function () { applyTemplate(tp); });
    $('templateChips').appendChild(b);
  });
  function applyTemplate(tp) {
    var fonts = [];
    ['front', 'back'].forEach(function (s) { (tp[s] || []).forEach(function (p) { fonts.push(T.ensureFont(p.text.font || 'inter')); }); });
    Promise.all(fonts).then(function () {
      ['front', 'back'].forEach(function (s) {
        layers[s] = []; selected[s] = null;
        (tp[s] || []).forEach(function (p) { addText(s, p); });
      });
      state.side = 'front';
      drawFaces(); renderPanel(); updatePrice();
      if (state.view !== 'front') setView('front');
      if (window.FG) FG.toast('Template added. Tap the text to change it.');
    });
  }

  // ---------------- options ----------------
  function chipGroup(boxId, items, key) {
    var box = $(boxId);
    items.forEach(function (it) {
      var b = el('button', null, it.label); b.type = 'button';
      b.setAttribute('aria-pressed', state[key] === it.value);
      b.addEventListener('click', function () {
        state[key] = it.value;
        box.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
        if (key === 'type') drawFaces();
      });
      box.appendChild(b);
    });
  }
  chipGroup('typeChips', [{ value: 'round-neck', label: 'Round neck' }, { value: 'v-neck', label: 'V-neck' },
                          { value: 'polo', label: 'Polo' }, { value: 'collar', label: 'Collar' }], 'type');
  chipGroup('sizeChips', ['S', 'M', 'L', 'XL', '2XL', '3XL'].map(function (s) { return { value: s, label: s }; }), 'size');

  S.COLORS.forEach(function (c) {
    var b = el('button', 'swatch'); b.type = 'button';
    b.style.setProperty('--sw', c.hex);
    b.title = c.name;
    b.setAttribute('aria-label', c.name);
    b.setAttribute('aria-pressed', c.value === state.color);
    b.addEventListener('click', function () {
      state.color = c.value;
      $('colorName').textContent = c.name;
      document.querySelectorAll('#swatches .swatch').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
      stage.style.setProperty('--shirt', c.hex);
      stage.classList.toggle('light-shirt', S.isLight(c.value));
    });
    $('swatches').appendChild(b);
  });

  function setQty(n) { state.qty = Math.max(1, Math.min(50, parseInt(n, 10) || 1)); $('qtyInput').value = state.qty; updatePrice(); }
  $('qtyMinus').addEventListener('click', function () { setQty(state.qty - 1); });
  $('qtyPlus').addEventListener('click', function () { setQty(state.qty + 1); });
  $('qtyInput').addEventListener('change', function () { setQty(this.value); });

  // size chart
  function openSheet(id) { $(id).hidden = false; document.documentElement.classList.add('no-scroll'); $(id).querySelector('[data-close]').focus(); }
  function closeSheet(id) { $(id).hidden = true; document.documentElement.classList.remove('no-scroll'); }
  $('sizeChartBtn').addEventListener('click', function () { openSheet('sizeSheet'); });
  $('sizeSheet').addEventListener('click', function (e) { if (e.target === this || e.target.closest('[data-close]')) closeSheet('sizeSheet'); });

  // ---------------- price ----------------
  function updatePrice() {
    var lines = [], each = 0;
    ['front', 'back'].forEach(function (s) {
      var b = sideBox(s);
      if (!b) return;
      each += b.w * b.h * RATE;
      lines.push('<div class="row"><span>' + cap(s) + ' · ' + b.w + '×' + b.h + ' cm</span><span>' + money(b.w * b.h * RATE) + '</span></div>');
    });
    var sub = each * state.qty, tax = Math.round(sub * GST * 100) / 100;
    if (state.qty > 1) lines.push('<div class="row"><span>× ' + state.qty + '</span><span>' + money(sub) + '</span></div>');
    lines.push('<div class="row"><span>GST 18%</span><span>' + money(tax) + '</span></div>');
    lines.push('<div class="row total"><span>Total</span><span>' + money(sub + tax) + '</span></div>');
    $('priceLines').innerHTML = each ? lines.join('') : '<div class="row"><span>Add a design or text to see the price</span><span></span></div>';
    $('barTotal').textContent = money(each ? sub + tax : 0);
    var btn = $('mainBtn');
    if (btn.dataset.busy) return;
    btn.disabled = !each;
    btn.textContent = each ? 'Add to cart' : 'Add a design';
  }

  // ---------------- building the cart item ----------------
  // A side that is just one of our designs stays a catalog print. Anything else (uploads, text,
  // several items) is drawn into one print-ready picture and saved to the customer's account.
  function canvasFor(L, wpx) {
    if (L.kind === 'text') return T.render(L.text, wpx);
    return L.img;
  }
  async function composite(side) {
    var b = sideBox(side);
    var ppc = PRINT_PX_PER_CM;
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(b.rw * ppc)); c.height = Math.max(1, Math.round(b.rh * ppc));
    var ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    for (var i = 0; i < layers[side].length; i++) {
      var L = layers[side][i];
      var w = L.wcm * ppc, h = hcm(L) * ppc;
      var vis = canvasFor(L, Math.round(w));
      ctx.save();
      ctx.translate((L.cx / 100 * MAX_W - b.x) * ppc, (L.cy / 100 * MAX_H - b.y) * ppc);
      ctx.rotate(L.rot * Math.PI / 180);
      ctx.drawImage(vis, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    var url = c.toDataURL('image/png');
    if (url.length > 7000000) {   // keep the upload under the limit
      var c2 = document.createElement('canvas');
      var k = Math.sqrt(6500000 / url.length);
      c2.width = Math.round(c.width * k); c2.height = Math.round(c.height * k);
      c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
      url = c2.toDataURL('image/png');
    }
    return url;
  }
  async function saveArtwork(dataUrl, name) {
    var res = await fetch('/uploadArtwork', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                              body: JSON.stringify({ image: dataUrl, name: name }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok || !data.success) throw new Error(data.message || 'Upload failed');
    return data.url;
  }
  async function sidePrint(side) {
    var list = layers[side], b = sideBox(side);
    if (!list.length) return null;
    if (list.length === 1 && list[0].kind === 'catalog') {
      var L = list[0];
      // priced by the box it covers (a turned design covers more), drawn at its own size
      return { name: L.name, image: L.src, w: b.w, h: b.h,
               cx: Math.round(L.cx), cy: Math.round(L.cy), wmm: Math.round(L.wcm * 10), hmm: Math.round(hcm(L) * 10), rot: L.rot };
    }
    var url;
    if (list.length === 1 && list[0].kind === 'upload' && !list[0].rot) {
      var U = list[0];
      if (!U.artUrl) U.artUrl = await saveArtwork(U.src, U.name);
      url = U.artUrl;
    } else {
      url = await saveArtwork(await composite(side), 'Your design');
    }
    return { name: 'Your design', image: url, w: b.w, h: b.h,
             cx: Math.round((b.x + b.rw / 2) / MAX_W * 100), cy: Math.round((b.y + b.rh / 2) / MAX_H * 100),
             wmm: Math.round(b.rw * 10), hmm: Math.round(b.rh * 10), rot: 0 };
  }
  async function buildItem() {
    var main = layers.front.length ? 'front' : 'back', second = OTHER[main];
    var p = await sidePrint(main), q = await sidePrint(second);
    var item = {
      name: p.name, image: p.image, quantity: state.qty,
      design_side: cap(main), placement_position: 'CENTER',
      design_width: p.w, design_height: p.h,
      gender: 'male', tshirt_color: state.color, tshirt_size: state.size, tshirt_type: state.type,
      custom_requirements: $('notesInput').value.trim().slice(0, 500)
    };
    [[main, p], [second, q]].forEach(function (pair) {
      var s = pair[0], x = pair[1];
      if (!x) return;
      item[s + '_position_x'] = x.cx; item[s + '_position_y'] = x.cy;
      item[s + '_width'] = x.wmm; item[s + '_height'] = x.hmm; item[s + '_rotation'] = x.rot;
    });
    if (q) {
      item.second_design_name = q.name;
      item.second_design_width = q.w;
      item.second_design_height = q.h;
      item.second_image = q.image;
    }
    item.price = sidePrice(main) + sidePrice(second);
    return item;
  }

  function showMsg(html, ok) {
    var m = $('resultMsg');
    m.className = 'notice ' + (ok ? 'ok' : 'bad');
    m.innerHTML = html;
    m.hidden = false;
    m.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function currentUser() { try { return JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (e) { return null; } }
  function busy(on, label) {
    var b = $('mainBtn');
    if (on) { b.dataset.busy = '1'; b.disabled = true; b.textContent = label; }
    else { delete b.dataset.busy; updatePrice(); }
  }

  async function addToCart(user) {
    var key = 'cart_' + user.username, cart;
    var heavy = ['front', 'back'].some(function (s) { return layers[s].some(function (L) { return L.kind !== 'catalog'; }) || layers[s].length > 1; });
    busy(true, heavy ? 'Preparing print…' : 'Adding…');
    try {
      var item = await buildItem();
      try { cart = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { cart = []; }
      cart.push(item);
      var res = await fetch('/syncUserData', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                               body: JSON.stringify({ username: user.username, cart: cart, wishlist: null }) });
      var data = await res.json();
      if (!data.success) throw new Error(data.message || 'Could not save');
      localStorage.setItem(key, JSON.stringify(cart));
      window.dispatchEvent(new StorageEvent('storage', { key: key }));
      $('resultMsg').hidden = true;
      if (window.FG) FG.toast('Added to cart', { href: 'cart.html', label: 'View cart' });
    } catch (e) {
      showMsg("Couldn't add to cart: " + escapeHTML(e.message) + '. Please try again.', false);
    } finally { busy(false); }
  }

  $('mainBtn').addEventListener('click', function () {
    if (!layers.front.length && !layers.back.length) return;
    var user = currentUser();
    if (!user) {
      var next = encodeURIComponent('design.html' + location.search);
      showMsg('<a href="login.html?next=' + next + '">Log in</a> or <a href="register.html?next=' + next + '">create an account</a> to continue. Your design stays on this page.', false);
      return;
    }
    addToCart(user);
  });

  // ---------------- share a design ----------------
  function serialise() {
    var images = [], out = { color: state.color, type: state.type, front: [], back: [] };
    ['front', 'back'].forEach(function (s) {
      layers[s].forEach(function (L) {
        var base = { kind: L.kind, cx: L.cx, cy: L.cy, wcm: Math.round(L.wcm * 10) / 10, rot: L.rot };
        if (L.kind === 'text') base.text = L.text;
        else if (L.kind === 'catalog') { base.id = L.id; base.name = L.name; base.src = L.src; }
        else { base.name = L.name; base.img = images.length; images.push(L.src); }
        out[s].push(base);
      });
    });
    return { state: out, images: images };
  }
  $('shareBtn').addEventListener('click', async function () {
    if (!layers.front.length && !layers.back.length) { if (window.FG) FG.toast('Add a design first'); return; }
    var user = currentUser();
    if (!user) { location.href = 'login.html?next=' + encodeURIComponent('design.html'); return; }
    var btn = this;
    btn.disabled = true;
    try {
      var res = await fetch('/shareDesign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(serialise()) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.success) throw new Error(data.message || 'Could not create a link');
      var link = location.origin + '/design.html?share=' + encodeURIComponent(data.token);
      if (navigator.share) {
        try { await navigator.share({ title: 'My T-shirt design', text: 'See my T-shirt design on Fine Graphics', url: link }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
      }
      try { await navigator.clipboard.writeText(link); if (window.FG) FG.toast('Link copied'); }
      catch (e) { window.prompt('Copy this link', link); }
    } catch (e) {
      if (window.FG) FG.toast(e.message);
    } finally { btn.disabled = false; }
  });
  async function loadShare(token) {
    stageStatus('Loading design…');
    var data = await getJSON('/getShare/' + encodeURIComponent(token));
    if (!data.success) throw new Error('not found');
    var st = data.state;
    if (st.color) { state.color = st.color; document.querySelectorAll('#swatches .swatch').forEach(function (b) { b.setAttribute('aria-pressed', b.title.toLowerCase() === st.color); }); }
    if (st.type) { state.type = st.type; document.querySelectorAll('#typeChips button').forEach(function (b, i) { b.setAttribute('aria-pressed', ['round-neck', 'v-neck', 'polo', 'collar'][i] === st.type); }); }
    for (var s of ['front', 'back']) {
      for (var p of (st[s] || [])) {
        if (p.kind === 'text') { await T.ensureFont(p.text.font); addText(s, { text: p.text, wcm: p.wcm, cx: p.cx, cy: p.cy, rot: p.rot }); }
        else await addImage(s, { kind: p.kind, id: p.id, name: p.name, src: p.src, wcm: p.wcm, cx: p.cx, cy: p.cy, rot: p.rot });
      }
    }
    stageStatus('');
    $('pageTitle').textContent = 'Shared design';
    $('pageSub').textContent = 'Change anything you like, then add it to your cart.';
    state.side = layers.front.length ? 'front' : 'back';
    drawFaces(); renderPanel(); updatePrice();
    if (state.side === 'back') setView('back');
  }

  // ---------------- loading state ----------------
  function stageStatus(text, retry) {
    var e = stage.querySelector('.stage-status');
    stage.classList.toggle('loading', !!text);
    if (!text) { if (e) e.remove(); return; }
    if (!e) { e = el('div', 'stage-status'); e.setAttribute('role', 'status'); stage.appendChild(e); }
    e.textContent = text;
    if (retry) { var b = el('button', null, 'Retry'); b.type = 'button'; b.addEventListener('click', retry); e.appendChild(b); }
  }

  // ---------------- start ----------------
  async function init() {
    drawFaces();
    applyTransform();
    renderPanel();
    updatePrice();
    getJSON('/getSiteSettings').then(function (res) {
      if (!res || !res.success) return;
      RATE = parseFloat(res.settings.price_per_sq_cm) || RATE;
      DELIVERY = [parseInt(res.settings.delivery_min_days, 10) || 4, parseInt(res.settings.delivery_max_days, 10) || 7];
      $('deliveryNote').textContent = 'Delivered in ' + DELIVERY[0] + '–' + DELIVERY[1] + ' days';
      updatePrice();
    }).catch(function () {});
    var share = params.get('share');
    if (share) {
      try { await loadShare(share); } catch (e) { stageStatus(''); $('pageSub').textContent = 'That shared design was not found. Start a new one below.'; }
      return;
    }
    var id = parseInt(params.get('design'), 10);
    if (!id) return;
    stageStatus('Loading design…');
    try {
      var data = await getJSON('/getDesign/' + id);
      if (!data.success) throw new Error(data.notFound ? 'not found' : data.message);
      var d = data.design;
      $('pageTitle').textContent = d.name;
      $('pageSub').textContent = (d.category ? d.category + ' · ' : '') + 'Add text, change colour, size and placement.';
      document.title = d.name + ' T-shirt | Fine Graphics';
      after('front')(await addImage('front', { kind: 'catalog', id: d.id, name: d.name, src: d.image_url }));
      loadReviews(d.name);
    } catch (e) {
      if (/not found/i.test(e.message || '')) { stageStatus(''); $('pageSub').textContent = 'That design was not found. Start a new one below.'; }
      else stageStatus("Couldn't load", init);
    }
  }

  async function loadReviews(name) {
    try {
      var res = await (await fetch('/getReviews?design=' + encodeURIComponent(name))).json();
      if (!res.success || !res.reviews.length) return;
      $('reviewsAvg').textContent = '★ ' + Number(res.average).toFixed(1) + ' · ' + res.count;
      var list = $('reviewsList');
      res.reviews.slice(0, 10).forEach(function (r) {
        var d = el('div', 'review');
        var stars = el('span', 'stars', '★★★★★'.slice(0, r.rating) + '☆☆☆☆☆'.slice(0, 5 - r.rating));
        stars.setAttribute('aria-label', r.rating + ' out of 5');
        d.appendChild(stars); d.appendChild(el('strong', null, r.name || 'Customer'));
        if (r.comment) d.appendChild(el('p', null, r.comment));
        if (r.photo && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(r.photo)) {
          var img = el('img'); img.src = r.photo; img.alt = 'Customer photo'; img.loading = 'lazy'; d.appendChild(img);
        }
        list.appendChild(d);
      });
      $('reviews').hidden = false;
    } catch (e) { /* reviews are optional */ }
  }

  init();
})();
