/* Fine Graphics - T-shirt designer: a separate design on the front and the back */
(function () {
  'use strict';

  var S = window.FGShirt;
  var params = new URLSearchParams(location.search);
  var MAX_W = S.PRINT.wCm, MAX_H = S.PRINT.hCm, MIN_CM = 4, RATE = 10, GST = 0.18;
  var OTHER = { front: 'back', back: 'front' };

  // One entry per side: null, or { kind: 'catalog'|'upload', id, name, src, aspect, wcm, cx, cy, rot, file }
  var prints = { front: null, back: null };
  var state = { color: 'black', side: 'front', view: 'front', gender: 'male', type: 'round-neck', size: 'M', qty: 1 };

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), shirt3d = $('shirt3d');
  var printEls = { front: null, back: null };

  function cur() { return prints[state.side]; }
  function hcm(p) { return p.wcm * p.aspect; }
  function wInt(p) { return Math.max(1, Math.round(p.wcm)); }
  function hInt(p) { return Math.max(1, Math.round(hcm(p))); }
  function sidePrice(p) { return p ? wInt(p) * hInt(p) * RATE : 0; }
  function money(n) { return '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function maxWidth(p) { return Math.min(MAX_W, MAX_H / p.aspect); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------------- drawing ----------------
  function drawFaces() {
    ['front', 'back'].forEach(function (side) {
      var face = side === 'front' ? $('faceFront') : $('faceBack');
      var opts = { fit: state.gender, type: state.type, side: side };
      face.innerHTML = S.baseSVG(opts) + '<div class="print-area"><div class="guide"></div></div>' + S.shadeSVG(opts);
      var area = face.querySelector('.print-area');
      printEls[side] = null;
      if (prints[side]) area.appendChild(buildPrint(side));
      else {
        var empty = document.createElement('div');
        empty.className = 'empty-print';
        empty.textContent = side === state.side ? 'Add a design for the ' + side : '';
        area.appendChild(empty);
      }
    });
    stage.style.setProperty('--shirt', S.colorHex(state.color));
    stage.classList.toggle('light-shirt', S.isLight(state.color));
  }

  function buildPrint(side) {
    var p = prints[side];
    var el = document.createElement('div');
    el.className = 'print';
    el.tabIndex = 0;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', cap(side) + ' design. Arrow keys move it, plus and minus resize it.');
    var img = document.createElement('img');
    img.src = p.src;
    img.alt = '';
    el.appendChild(img);
    el.insertAdjacentHTML('beforeend', '<span class="outline"></span><span class="handle resize" title="Drag to resize"></span>' +
      '<span class="handle rotate" title="Drag to turn"></span><span class="size-tag"></span>');
    printEls[side] = el;
    attachPrintEvents(el, side);
    layoutPrint(side);
    return el;
  }

  function layoutPrint(side) {
    var p = prints[side], el = printEls[side];
    if (p && el) {
      el.style.left = p.cx + '%';
      el.style.top = p.cy + '%';
      el.style.width = (p.wcm / MAX_W * 100) + '%';
      el.style.height = (hcm(p) / MAX_H * 100) + '%';
      el.style.transform = 'translate(-50%, -50%) rotate(' + p.rot + 'deg)';
      el.querySelector('.size-tag').textContent = wInt(p) + ' × ' + hInt(p) + ' cm';
    }
    if (side === state.side) renderSidePanel();
    updatePrice();
  }

  function clampPosition(p) {
    var halfW = p.wcm / MAX_W * 50, halfH = hcm(p) / MAX_H * 50;
    p.cx = Math.round(Math.min(100 - halfW, Math.max(halfW, p.cx)) * 10) / 10;
    p.cy = Math.round(Math.min(100 - halfH, Math.max(halfH, p.cy)) * 10) / 10;
  }

  function setWidth(side, w) {
    var p = prints[side];
    if (!p) return;
    p.wcm = Math.max(MIN_CM, Math.min(maxWidth(p), w));
    clampPosition(p);
    layoutPrint(side);
  }

  // ---------------- side panel ----------------
  function renderSidePanel() {
    var side = state.side, p = prints[side];
    $('tabFront').setAttribute('aria-selected', side === 'front');
    $('tabBack').setAttribute('aria-selected', side === 'back');
    ['front', 'back'].forEach(function (s) {
      var q = prints[s], el = $(s === 'front' ? 'stateFront' : 'stateBack');
      el.textContent = q ? '✓ ' + wInt(q) + '×' + hInt(q) + ' cm' : (s === 'back' ? '+ Add' : 'Empty');
      el.classList.toggle('on', !!q);
    });
    $('sideEmpty').hidden = !!p;
    $('sideFilled').hidden = !p;
    $('emptyText').textContent = 'Add a design to the ' + side + (side === 'back' && prints.front ? ' (optional)' : '');
    if (!p) return;
    $('printThumb').src = p.src;
    $('printName').textContent = p.name;
    $('printSize').textContent = wInt(p) + ' × ' + hInt(p) + ' cm · ' + money(sidePrice(p)) +
      (p.kind === 'upload' ? ' (estimate)' : '');
    $('widthRange').max = Math.floor(maxWidth(p) * 2) / 2;
    $('widthRange').value = p.wcm;
    $('widthOut').textContent = wInt(p) + ' cm';
    $('rotateRange').value = p.rot;
    $('rotateOut').textContent = p.rot + '°';
  }

  function selectSide(side) {
    state.side = side;
    drawFaces();
    renderSidePanel();
    if (state.view !== side) setView(side);
  }
  $('tabFront').addEventListener('click', function () { selectSide('front'); });
  $('tabBack').addEventListener('click', function () { selectSide('back'); });

  // ---------------- 3D view ----------------
  var baseAngle = 0, tilt = { x: 0, y: 0 }, editing = false, editTimer = null;
  function applyTransform() {
    shirt3d.style.setProperty('--base', baseAngle + 'deg');
    shirt3d.style.transform = 'rotateY(' + (baseAngle + tilt.y) + 'deg) rotateX(' + tilt.x + 'deg)';
  }
  function setView(view) {
    state.view = view;
    baseAngle = view === 'back' ? 180 : 0;
    tilt = { x: 0, y: 0 };
    shirt3d.classList.add('flipping');
    applyTransform();
    setTimeout(function () { shirt3d.classList.remove('flipping'); }, 820);
    $('viewFront').setAttribute('aria-pressed', view === 'front');
    $('viewBack').setAttribute('aria-pressed', view === 'back');
  }
  function startEditing() { editing = true; stage.classList.add('editing'); tilt = { x: 0, y: 0 }; applyTransform(); clearTimeout(editTimer); }
  function stopEditingSoon() {
    clearTimeout(editTimer);
    editTimer = setTimeout(function () { editing = false; stage.classList.remove('editing'); }, 1400);
  }

  var swipe = null;
  stage.addEventListener('pointermove', function (e) {
    if (editing || swipe || e.pointerType !== 'mouse') return;
    var r = stage.getBoundingClientRect();
    tilt = { x: -((e.clientY - r.top) / r.height - 0.5) * 10, y: ((e.clientX - r.left) / r.width - 0.5) * 22 };
    applyTransform();
  });
  stage.addEventListener('pointerleave', function () { if (!editing) { tilt = { x: 0, y: 0 }; applyTransform(); } });
  stage.addEventListener('pointerdown', function (e) {
    if (e.target.closest('.print') || e.pointerType === 'mouse') return;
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
    tilt = { x: 0, y: 0 };
    applyTransform();
    shirt3d.classList.remove('spin');
    void shirt3d.offsetWidth;
    shirt3d.classList.add('spin');
  });
  shirt3d.addEventListener('animationend', function () { shirt3d.classList.remove('spin'); });
  $('viewFront').addEventListener('click', function () { setView('front'); });
  $('viewBack').addEventListener('click', function () { setView('back'); });

  // ---------------- drag, resize, turn ----------------
  function attachPrintEvents(el, side) {
    var mode = null, start = null;
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (state.side !== side) { state.side = side; renderSidePanel(); }
      startEditing();
      var p = prints[side], area = el.parentElement.getBoundingClientRect();
      var handle = e.target.classList.contains('handle') ? e.target : null;
      mode = handle ? (handle.classList.contains('resize') ? 'resize' : 'rotate') : 'move';
      start = { x: e.clientX, y: e.clientY, cx: p.cx, cy: p.cy, w: p.wcm, area: area };
      el.classList.add('dragging');
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', function (e) {
      if (!mode) return;
      var p = prints[side], a = start.area;
      if (mode === 'move') {
        p.cx = start.cx + (e.clientX - start.x) / a.width * 100;
        p.cy = start.cy + (e.clientY - start.y) / a.height * 100;
        clampPosition(p);
        layoutPrint(side);
      } else if (mode === 'resize') {
        setWidth(side, start.w + (e.clientX - start.x) / a.width * MAX_W * 2);
      } else {
        var cx = a.left + a.width * p.cx / 100, cy = a.top + a.height * p.cy / 100;
        var deg = Math.round(Math.atan2(e.clientX - cx, cy - e.clientY) * 180 / Math.PI);
        p.rot = Math.abs(deg) < 4 ? 0 : Math.max(-180, Math.min(180, deg));
        layoutPrint(side);
      }
    });
    function end() { if (mode) { mode = null; el.classList.remove('dragging'); stopEditingSoon(); } }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', function (e) {
      var p = prints[side], step = e.shiftKey ? 5 : 1, moved = true;
      if (e.key === 'ArrowLeft') p.cx -= step;
      else if (e.key === 'ArrowRight') p.cx += step;
      else if (e.key === 'ArrowUp') p.cy -= step;
      else if (e.key === 'ArrowDown') p.cy += step;
      else if (e.key === '+' || e.key === '=') { setWidth(side, p.wcm + 1); return; }
      else if (e.key === '-') { setWidth(side, p.wcm - 1); return; }
      else moved = false;
      if (moved) { e.preventDefault(); clampPosition(p); layoutPrint(side); }
    });
  }

  $('widthRange').addEventListener('input', function () { setWidth(state.side, parseFloat(this.value)); });
  $('rotateRange').addEventListener('input', function () {
    var p = cur(); if (!p) return;
    p.rot = parseInt(this.value, 10) || 0; layoutPrint(state.side);
  });
  $('centerBtn').addEventListener('click', function () {
    var p = cur(); if (!p) return;
    p.cx = 50; p.cy = 40; p.rot = 0; clampPosition(p); layoutPrint(state.side);
  });
  $('chestBtn').addEventListener('click', function () {
    var p = cur(); if (!p) return;
    p.rot = 0; setWidth(state.side, 9); p.cx = state.side === 'front' ? 72 : 50; p.cy = 16; clampPosition(p); layoutPrint(state.side);
  });
  $('fullBtn').addEventListener('click', function () {
    var p = cur(); if (!p) return;
    p.rot = 0; setWidth(state.side, 30); p.cx = 50; p.cy = 50; clampPosition(p); layoutPrint(state.side);
  });
  // Quick quarter turn: 0 → 90 → 180 → -90 → 0
  $('turn90Btn').addEventListener('click', function () {
    var p = cur(); if (!p) return;
    var next = Math.round(p.rot / 90) * 90 + 90;
    if (next > 180) next -= 360;
    p.rot = next;
    clampPosition(p);
    layoutPrint(state.side);
  });
  $('removeBtn').addEventListener('click', function () {
    prints[state.side] = null;
    drawFaces(); renderSidePanel(); updatePrice();
  });
  $('replaceBtn').addEventListener('click', function () {
    var p = cur();
    if (p && p.kind === 'upload') $('uploadInput').click();
    else openPicker();
  });

  // ---------------- placing a design on a side ----------------
  function placeOnSide(side, info) {
    var probe = new Image();
    probe.onload = function () {
      var aspect = probe.naturalHeight / probe.naturalWidth || 1;
      var p = { kind: info.kind, id: info.id || null, name: info.name, src: info.src, aspect: aspect, rot: 0, cx: 50, cy: 0 };
      p.wcm = Math.min(side === 'back' ? 26 : 20, maxWidth(p));
      p.cy = side === 'back' ? 40 : Math.max(30, hcm(p) / MAX_H * 50 + 2);
      clampPosition(p);
      prints[side] = p;
      state.side = side;
      drawFaces();
      renderSidePanel();
      if (state.view !== side) setView(side);
      $('resultMsg').hidden = true;
    };
    probe.onerror = function () { showMsg("That image couldn't be opened. Please try another file.", false); };
    probe.src = info.src;
  }

  // ---------------- upload ----------------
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
      placeOnSide(state.side, { kind: 'upload', name: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40) || 'Your design', src: src });
    } catch (e) {
      showMsg(escapeHTML(e.message), false);
    }
  });

  // ---------------- catalog picker ----------------
  var catalog = null;
  function openPicker() {
    $('picker').hidden = false;
    document.documentElement.classList.add('fg-no-scroll');
    $('pickerTitle').textContent = 'Choose a design for the ' + state.side;
    $('pickerSearch').value = '';
    $('pickerClose').focus();
    if (!catalog) {
      fetch('/getDesigns').then(function (r) { return r.json(); }).then(function (res) {
        catalog = (res && res.designs) || [];
        renderPicker('');
      }).catch(function () { $('pickerGrid').innerHTML = '<p class="fine-print">Could not load designs. Please try again.</p>'; });
    } else renderPicker('');
  }
  function closePicker() {
    $('picker').hidden = true;
    document.documentElement.classList.remove('fg-no-scroll');
  }
  function renderPicker(q) {
    var grid = $('pickerGrid');
    grid.innerHTML = '';
    q = q.toLowerCase();
    var list = catalog.filter(function (d) {
      return d.image_url && (!q || d.name.toLowerCase().indexOf(q) >= 0 || (d.category || '').toLowerCase().indexOf(q) >= 0);
    });
    if (!list.length) { grid.innerHTML = '<p class="fine-print">No designs found.</p>'; return; }
    list.forEach(function (d) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pick-card';
      var img = document.createElement('img');
      img.src = d.image_url;
      img.alt = '';
      img.loading = 'lazy';
      var name = document.createElement('span');
      name.textContent = d.name;
      b.appendChild(img); b.appendChild(name);
      b.addEventListener('click', function () {
        closePicker();
        placeOnSide(state.side, { kind: 'catalog', id: d.id, name: d.name, src: img.src });
      });
      grid.appendChild(b);
    });
  }
  $('pickBtn').addEventListener('click', openPicker);
  $('pickerClose').addEventListener('click', closePicker);
  $('picker').addEventListener('click', function (e) { if (e.target === $('picker')) closePicker(); });
  $('pickerSearch').addEventListener('input', function () { renderPicker(this.value); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('picker').hidden) closePicker(); });

  // ---------------- options ----------------
  function chipGroup(boxId, items, key) {
    var box = $(boxId);
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = it.label;
      b.setAttribute('aria-pressed', state[key] === it.value);
      b.addEventListener('click', function () {
        state[key] = it.value;
        box.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
        if (key === 'gender' || key === 'type') drawFaces();
      });
      box.appendChild(b);
    });
  }
  chipGroup('genderChips', [{ value: 'male', label: "Men's" }, { value: 'female', label: "Women's" }], 'gender');
  chipGroup('typeChips', [{ value: 'round-neck', label: 'Round neck' }, { value: 'v-neck', label: 'V-neck' },
                          { value: 'polo', label: 'Polo' }, { value: 'collar', label: 'Collar' }], 'type');
  chipGroup('sizeChips', ['S', 'M', 'L', 'XL', '2XL', '3XL'].map(function (s) { return { value: s, label: s }; }), 'size');

  S.COLORS.forEach(function (c) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.setProperty('--sw', c.hex);
    b.title = c.name;
    b.setAttribute('aria-label', c.name);
    b.setAttribute('aria-pressed', c.value === state.color);
    b.addEventListener('click', function () {
      state.color = c.value;
      $('colorName').textContent = c.name;
      document.querySelectorAll('.swatch').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
      stage.style.setProperty('--shirt', c.hex);
      stage.classList.toggle('light-shirt', S.isLight(c.value));
    });
    $('swatches').appendChild(b);
  });

  function setQty(n) {
    state.qty = Math.max(1, Math.min(50, parseInt(n, 10) || 1));
    $('qtyInput').value = state.qty;
    updatePrice();
  }
  $('qtyMinus').addEventListener('click', function () { setQty(state.qty - 1); });
  $('qtyPlus').addEventListener('click', function () { setQty(state.qty + 1); });
  $('qtyInput').addEventListener('change', function () { setQty(this.value); });

  // ---------------- price + main button ----------------
  function hasUpload() { return ['front', 'back'].some(function (s) { return prints[s] && prints[s].kind === 'upload'; }); }

  function updatePrice() {
    var lines = [], each = 0;
    ['front', 'back'].forEach(function (s) {
      var p = prints[s];
      if (!p) return;
      each += sidePrice(p);
      lines.push('<div><span>' + cap(s) + ' print · ' + wInt(p) + '×' + hInt(p) + ' cm</span><span>' + money(sidePrice(p)) + '</span></div>');
    });
    var sub = each * state.qty, tax = Math.round(sub * GST * 100) / 100;
    if (state.qty > 1) lines.push('<div><span>× ' + state.qty + ' T-shirts</span><span>' + money(sub) + '</span></div>');
    lines.push('<div><span>GST (18%)</span><span>' + money(tax) + '</span></div>');
    lines.push('<div class="total"><span>' + (hasUpload() ? 'Estimated total' : 'Total') + '</span><span>' + money(sub + tax) + '</span></div>');
    $('priceLines').innerHTML = each ? lines.join('') : '<div class="total"><span>Total</span><span>₹0</span></div>';
    var btn = $('mainBtn');
    if (btn.dataset.busy) return;
    btn.disabled = !each;
    btn.textContent = !each ? 'Add a design to continue' : hasUpload() ? 'Send for printing' : 'Add to cart';
    $('codNote').textContent = hasUpload()
      ? "💵 We'll call you to confirm the price before printing. Pay cash on delivery."
      : '💵 Cash on delivery · Printed in Tirupur';
  }

  function placementName(p) {
    var col = p.cx < 33.3 ? 'LEFT' : p.cx > 66.6 ? 'RIGHT' : 'CENTER';
    var row = p.cy < 33.3 ? 'TOP' : p.cy > 66.6 ? 'BOTTOM' : 'CENTER';
    return col === 'CENTER' && row === 'CENTER' ? 'CENTER' : col + ' ' + row;
  }

  // The first side with a design is the main print; the other side (if any) is the second print.
  function buildItem() {
    var main = prints.front ? 'front' : 'back', second = OTHER[main];
    var p = prints[main], q = prints[second];
    var item = {
      name: p.name, image: p.src, quantity: state.qty, price: sidePrice(p) + sidePrice(q),
      design_side: cap(main), placement_position: placementName(p),
      design_width: wInt(p), design_height: hInt(p),
      gender: state.gender, tshirt_color: state.color, tshirt_size: state.size, tshirt_type: state.type,
      custom_requirements: $('notesInput').value.trim().slice(0, 500)
    };
    [[main, p], [second, q]].forEach(function (pair) {
      var s = pair[0], x = pair[1];
      if (!x) return;
      item[s + '_position_x'] = Math.round(x.cx);
      item[s + '_position_y'] = Math.round(x.cy);
      item[s + '_width'] = Math.round(x.wcm * 10);
      item[s + '_height'] = Math.round(hcm(x) * 10);
      item[s + '_rotation'] = x.rot;
    });
    if (q) {
      item.second_design_name = q.name;
      item.second_design_width = wInt(q);
      item.second_design_height = hInt(q);
      item.second_image = q.src;
    }
    return item;
  }

  function showMsg(html, ok) {
    var m = $('resultMsg');
    m.className = 'msg ' + (ok ? 'ok' : 'err');
    m.innerHTML = html;
    m.hidden = false;
    m.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function currentUser() {
    try { return JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (e) { return null; }
  }
  function busy(on, label) {
    var b = $('mainBtn');
    if (on) { b.dataset.busy = '1'; b.disabled = true; b.textContent = label; }
    else { delete b.dataset.busy; updatePrice(); }
  }

  async function addToCart(user) {
    var item = buildItem(), key = 'cart_' + user.username, cart;
    try { cart = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { cart = []; }
    cart.push(item);
    busy(true, 'Adding...');
    try {
      var res = await fetch('/syncUserData', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                               body: JSON.stringify({ username: user.username, cart: cart, wishlist: null }) });
      var data = await res.json();
      if (!data.success) throw new Error(data.message || 'Could not save');
      localStorage.setItem(key, JSON.stringify(cart));
      window.dispatchEvent(new StorageEvent('storage', { key: key }));
      showMsg('✅ Added to your cart. <a href="cart.html">Go to cart</a> or design another.', true);
    } catch (e) {
      showMsg("Couldn't add to cart: " + escapeHTML(e.message) + '. Please try again.', false);
    } finally { busy(false); }
  }

  // Catalog designs are shown from a web address; a custom request needs the picture itself.
  async function asDataURL(src) {
    if (!src || src.indexOf('data:') === 0) return src;
    var blob = await (await fetch(src)).blob();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  async function sendCustom(user) {
    var item = buildItem();
    busy(true, 'Sending...');
    try {
      item.image = await asDataURL(item.image);
      if (item.second_image) item.second_image = await asDataURL(item.second_image);
      var body = Object.assign({}, item, { image: item.image, image_name: item.name, notes: item.custom_requirements });
      var res = await fetch('/customRequest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      var data = await res.json();
      if (!data.success) throw new Error(data.message || 'Could not send');
      showMsg('✅ Sent! Request <strong class="code">' + escapeHTML(data.request_id) + "</strong>. We'll call or WhatsApp you to confirm the price " +
              'before printing. Follow it in <a href="orders.html">My Orders</a>.', true);
    } catch (e) {
      showMsg(escapeHTML(e.message), false);
    } finally { busy(false); }
  }

  $('mainBtn').addEventListener('click', function () {
    if (!prints.front && !prints.back) return;
    var user = currentUser();
    if (!user) {
      showMsg('Please <a href="login.html">log in</a> or <a href="register.html">create an account</a> first. ' +
              'Keep this page open; your design stays here.', false);
      return;
    }
    if (hasUpload()) sendCustom(user); else addToCart(user);
  });

  // ---------------- start ----------------
  async function init() {
    drawFaces();
    applyTransform();
    renderSidePanel();
    updatePrice();
    var id = parseInt(params.get('design'), 10);
    if (!id) {
      $('pageTitle').textContent = params.get('custom') === '1' ? 'Print your own design' : 'Design your T-shirt';
      return;
    }
    try {
      var data = await (await fetch('/getDesign/' + id)).json();
      if (!data.success) throw new Error(data.message);
      var d = data.design;
      $('pageTitle').textContent = d.name;
      document.title = d.name + ' - Design Your T-Shirt - Fine Graphics';
      placeOnSide('front', { kind: 'catalog', id: d.id, name: d.name, src: d.image_url });
    } catch (e) {
      $('pageSub').innerHTML = 'That design was not found. <a href="index.html#designs">See all designs</a> or upload your own below.';
    }
  }
  init();
})();
