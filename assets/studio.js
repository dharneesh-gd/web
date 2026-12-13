/* Fine Graphics - T-shirt designer (catalog designs and customer uploads) */
(function () {
  'use strict';

  var S = window.FGShirt;
  var params = new URLSearchParams(location.search);
  var CUSTOM = params.get('custom') === '1';
  var MAX_W = S.PRINT.wCm, MAX_H = S.PRINT.hCm, MIN_CM = 4;

  var state = {
    design: null,          // { id, name, src }
    aspect: 1,             // image height / width
    color: 'black', side: 'front', view: 'front',
    wcm: 20, cx: 50, cy: 34, rot: 0,
    gender: 'male', type: 'round-neck', size: 'M', qty: 1
  };

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), shirt3d = $('shirt3d');
  var printEls = {};

  function hcm() { return state.wcm * state.aspect; }
  function wInt() { return Math.max(1, Math.round(state.wcm)); }
  function hInt() { return Math.max(1, Math.round(hcm())); }
  function money(n) { return '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 }); }
  function maxWidthForAspect() { return Math.min(MAX_W, MAX_H / state.aspect); }

  // ---------------- drawing ----------------
  function drawFaces() {
    ['front', 'back'].forEach(function (side) {
      var face = side === 'front' ? $('faceFront') : $('faceBack');
      var opts = { fit: state.gender, type: state.type, side: side };
      face.innerHTML = S.baseSVG(opts) +
        '<div class="print-area"><div class="guide"></div></div>' + S.shadeSVG(opts);
      var area = face.querySelector('.print-area');
      if (side === state.side) {
        if (state.design) area.appendChild(buildPrint());
        else if (CUSTOM) {
          var empty = document.createElement('div');
          empty.className = 'empty-print';
          empty.textContent = 'Upload your design to see it here';
          area.appendChild(empty);
        }
      }
    });
    stage.style.setProperty('--shirt', S.colorHex(state.color));
    stage.classList.toggle('light-shirt', S.isLight(state.color));
  }

  function buildPrint() {
    var el = document.createElement('div');
    el.className = 'print';
    el.tabIndex = 0;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Your design. Use arrow keys to move it.');
    var img = document.createElement('img');
    img.src = state.design.src;
    img.alt = '';
    el.appendChild(img);
    el.insertAdjacentHTML('beforeend', '<span class="outline"></span><span class="handle resize" title="Drag to resize"></span>' +
      '<span class="handle rotate" title="Drag to turn"></span><span class="size-tag"></span>');
    printEls.el = el;
    attachPrintEvents(el);
    layoutPrint();
    return el;
  }

  function layoutPrint() {
    var el = printEls.el;
    if (!el) return;
    var wPct = state.wcm / MAX_W * 100, hPct = hcm() / MAX_H * 100;
    el.style.left = state.cx + '%';
    el.style.top = state.cy + '%';
    el.style.width = wPct + '%';
    el.style.height = hPct + '%';
    el.style.transform = 'translate(-50%, -50%) rotate(' + state.rot + 'deg)';
    var tag = el.querySelector('.size-tag');
    if (tag) tag.textContent = wInt() + ' × ' + hInt() + ' cm';
    $('widthRange').value = state.wcm;
    $('widthRange').max = Math.floor(maxWidthForAspect() * 2) / 2;
    $('widthOut').textContent = wInt() + ' cm';
    $('rotateRange').value = state.rot;
    $('rotateOut').textContent = state.rot + '°';
    $('sizeLabel').textContent = state.design ? wInt() + ' × ' + hInt() + ' cm' : '';
    updatePrice();
  }

  function clampPosition() {
    var halfW = state.wcm / MAX_W * 50, halfH = hcm() / MAX_H * 50;
    state.cx = Math.min(100 - halfW, Math.max(halfW, state.cx));
    state.cy = Math.min(100 - halfH, Math.max(halfH, state.cy));
    state.cx = Math.round(state.cx * 10) / 10;
    state.cy = Math.round(state.cy * 10) / 10;
  }

  function setWidth(w) {
    state.wcm = Math.max(MIN_CM, Math.min(maxWidthForAspect(), w));
    clampPosition();
    layoutPrint();
  }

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
  function startEditing() {
    editing = true;
    stage.classList.add('editing');
    tilt = { x: 0, y: 0 };
    applyTransform();
    clearTimeout(editTimer);
  }
  function stopEditingSoon() {
    clearTimeout(editTimer);
    editTimer = setTimeout(function () { editing = false; stage.classList.remove('editing'); }, 1400);
  }

  // Desktop: the shirt follows the mouse a little. Phones: swipe sideways on the shirt to turn it.
  var swipe = null;
  stage.addEventListener('pointermove', function (e) {
    if (editing || swipe || e.pointerType !== 'mouse') return;
    var r = stage.getBoundingClientRect();
    var px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
    tilt = { x: -py * 10, y: px * 22 };
    applyTransform();
  });
  stage.addEventListener('pointerleave', function () {
    if (editing) return;
    tilt = { x: 0, y: 0 };
    applyTransform();
  });
  stage.addEventListener('pointerdown', function (e) {
    if (e.target.closest('.print') || e.pointerType === 'mouse') return;
    swipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  window.addEventListener('pointermove', function (e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    var dx = e.clientX - swipe.x;
    tilt = { x: 0, y: Math.max(-40, Math.min(40, dx / 3)) };
    applyTransform();
  });
  window.addEventListener('pointerup', function (e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    // A long swipe flips the shirt over; a short one springs back.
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

  // ---------------- dragging, resizing, turning ----------------
  function attachPrintEvents(el) {
    var mode = null, start = null;
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      startEditing();
      var area = el.parentElement.getBoundingClientRect();
      var handle = e.target.classList.contains('handle') ? e.target : null;
      mode = handle ? (handle.classList.contains('resize') ? 'resize' : 'rotate') : 'move';
      start = { x: e.clientX, y: e.clientY, cx: state.cx, cy: state.cy, w: state.wcm, area: area };
      el.classList.add('dragging');
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', function (e) {
      if (!mode) return;
      var a = start.area;
      if (mode === 'move') {
        state.cx = start.cx + (e.clientX - start.x) / a.width * 100;
        state.cy = start.cy + (e.clientY - start.y) / a.height * 100;
        clampPosition();
        layoutPrint();
      } else if (mode === 'resize') {
        var dxCm = (e.clientX - start.x) / a.width * MAX_W;
        setWidth(start.w + dxCm * 2);
      } else {
        var cxPx = a.left + a.width * state.cx / 100, cyPx = a.top + a.height * state.cy / 100;
        var deg = Math.round(Math.atan2(e.clientX - cxPx, cyPx - e.clientY) * 180 / Math.PI);
        if (Math.abs(deg) < 4) deg = 0; // snap straight
        state.rot = Math.max(-180, Math.min(180, deg));
        layoutPrint();
      }
    });
    function end() {
      if (!mode) return;
      mode = null;
      el.classList.remove('dragging');
      stopEditingSoon();
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 5 : 1, moved = true;
      if (e.key === 'ArrowLeft') state.cx -= step;
      else if (e.key === 'ArrowRight') state.cx += step;
      else if (e.key === 'ArrowUp') state.cy -= step;
      else if (e.key === 'ArrowDown') state.cy += step;
      else if (e.key === '+' || e.key === '=') { setWidth(state.wcm + 1); return; }
      else if (e.key === '-') { setWidth(state.wcm - 1); return; }
      else moved = false;
      if (moved) { e.preventDefault(); clampPosition(); layoutPrint(); }
    });
  }

  $('widthRange').addEventListener('input', function () { setWidth(parseFloat(this.value)); });
  $('rotateRange').addEventListener('input', function () { state.rot = parseInt(this.value, 10) || 0; layoutPrint(); });
  $('centerBtn').addEventListener('click', function () { state.cx = 50; state.cy = 40; state.rot = 0; clampPosition(); layoutPrint(); });
  $('chestBtn').addEventListener('click', function () {
    setSide('front');
    state.rot = 0; setWidth(9); state.cx = 72; state.cy = 18; clampPosition(); layoutPrint();
  });
  $('fullBtn').addEventListener('click', function () {
    state.rot = 0; setWidth(28); state.cx = 50; state.cy = 50; clampPosition(); layoutPrint();
  });

  function setSide(side) {
    state.side = side;
    $('sideFront').setAttribute('aria-pressed', side === 'front');
    $('sideBack').setAttribute('aria-pressed', side === 'back');
    drawFaces();
    if (state.view !== side) setView(side);
  }
  $('sideFront').addEventListener('click', function () { setSide('front'); });
  $('sideBack').addEventListener('click', function () { setSide('back'); });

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

  function updatePrice() {
    if (!state.design) {
      $('priceSub').textContent = '₹0'; $('priceTax').textContent = '₹0'; $('priceTotal').textContent = '₹0';
      return;
    }
    var each = wInt() * hInt() * 10;
    var sub = each * state.qty, tax = Math.round(sub * 0.18 * 100) / 100;
    $('priceEach').textContent = (CUSTOM ? 'Estimate: ' : '') + state.qty + ' × ' + money(each) + ' (' + wInt() + '×' + hInt() + ' cm print)';
    $('priceSub').textContent = money(sub);
    $('priceTax').textContent = money(tax);
    $('priceTotal').textContent = money(sub + tax);
  }

  // ---------------- placing a design ----------------
  function useImage(src, name, id) {
    var probe = new Image();
    probe.onload = function () {
      state.aspect = probe.naturalHeight / probe.naturalWidth || 1;
      state.design = { id: id, name: name, src: src };
      state.wcm = Math.min(20, maxWidthForAspect());
      state.cx = 50; state.cy = Math.max(30, hcm() / MAX_H * 50 + 2); state.rot = 0;
      clampPosition();
      drawFaces();
      layoutPrint();
    };
    probe.src = src;
  }

  function placementName() {
    var col = state.cx < 33.3 ? 'LEFT' : state.cx > 66.6 ? 'RIGHT' : 'CENTER';
    var row = state.cy < 33.3 ? 'TOP' : state.cy > 66.6 ? 'BOTTOM' : 'CENTER';
    return col === 'CENTER' && row === 'CENTER' ? 'CENTER' : col + ' ' + row;
  }

  function customization() {
    var item = {
      design_side: state.side === 'back' ? 'Back' : 'Front',
      placement_position: placementName(),
      design_width: wInt(), design_height: hInt(),
      gender: state.gender, tshirt_color: state.color, tshirt_size: state.size, tshirt_type: state.type,
      custom_requirements: $('notesInput').value.trim().slice(0, 500)
    };
    var p = state.side + '_';
    item[p + 'position_x'] = Math.round(state.cx);
    item[p + 'position_y'] = Math.round(state.cy);
    item[p + 'width'] = Math.round(state.wcm * 10);
    item[p + 'height'] = Math.round(hcm() * 10);
    item[p + 'rotation'] = state.rot;
    return item;
  }

  function showMsg(html, ok) {
    var m = $('resultMsg');
    m.className = 'msg ' + (ok ? 'ok' : 'err');
    m.innerHTML = html;
    m.hidden = false;
  }

  function currentUser() {
    try { return JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (e) { return null; }
  }

  // ---------------- add to cart (catalog design) ----------------
  async function addToCart() {
    var user = currentUser();
    if (!user) {
      showMsg('Please <a href="login.html">log in</a> to add this to your cart. Your design choices will stay on this page.', false);
      return;
    }
    if (!state.design) return;
    var btn = $('mainBtn');
    btn.disabled = true;
    var item = Object.assign({ name: state.design.name, price: wInt() * hInt() * 10, quantity: state.qty,
                               image: state.design.src }, customization());
    var key = 'cart_' + user.username, cart;
    try { cart = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { cart = []; }
    cart.push(item);
    try {
      var res = await fetch('/syncUserData', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                               body: JSON.stringify({ username: user.username, cart: cart, wishlist: null }) });
      var data = await res.json();
      if (!data.success) throw new Error(data.message || 'Could not save');
      localStorage.setItem(key, JSON.stringify(cart));
      showMsg('✅ Added to your cart. <a href="cart.html">Go to cart</a> or keep designing.', true);
    } catch (e) {
      showMsg("Couldn't add to cart: " + escapeHTML(e.message) + '. Please try again.', false);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------------- custom design upload ----------------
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
          // Shrink very large images so they upload quickly, keeping enough detail for printing.
          var max = 2000, scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * scale);
          c.height = Math.round(img.naturalHeight * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var out = file.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.92) : c.toDataURL('image/png');
          if (out.length > 7500000) out = c.toDataURL('image/jpeg', 0.85);
          if (out.length > 7500000) return reject(new Error('That image is too detailed to upload. Please use a smaller one.'));
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  $('uploadInput').addEventListener('change', async function () {
    var file = this.files && this.files[0];
    if (!file) return;
    $('resultMsg').hidden = true;
    try {
      var src = await readImage(file);
      useImage(src, 'Your design', null);
      $('uploadName').textContent = '✓ ' + file.name;
      $('designThumb').src = src;
    } catch (e) {
      showMsg(escapeHTML(e.message), false);
    }
  });

  async function sendCustom() {
    var user = currentUser();
    if (!user) {
      showMsg('Please <a href="login.html">log in</a> first so we can contact you about your design.', false);
      return;
    }
    if (!state.design) { showMsg('Please upload your design first.', false); return; }
    var btn = $('mainBtn');
    btn.disabled = true;
    btn.textContent = 'Sending...';
    try {
      var body = Object.assign({ image: state.design.src, image_name: $('uploadName').textContent.replace('✓ ', ''),
                                 quantity: state.qty, notes: $('notesInput').value.trim() }, customization());
      var res = await fetch('/customRequest', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                body: JSON.stringify(body) });
      var data = await res.json();
      if (!data.success) throw new Error(data.message || 'Could not send');
      showMsg('✅ Sent! Request <strong>' + escapeHTML(data.request_id) + '</strong>. We\'ll call or WhatsApp you to confirm the price ' +
              'before printing. Track it in <a href="orders.html">My Orders</a>.', true);
      btn.textContent = 'Sent ✓';
    } catch (e) {
      showMsg(escapeHTML(e.message), false);
      btn.disabled = false;
      btn.textContent = 'Send design for printing';
    }
  }

  // ---------------- start ----------------
  async function init() {
    drawFaces();
    applyTransform();
    if (CUSTOM) {
      $('designTitle').textContent = 'Print your own design';
      $('designSub').textContent = 'Upload your artwork, place it on the shirt and send it to us.';
      $('uploadCard').hidden = false;
      $('mainBtn').textContent = 'Send design for printing';
      $('mainBtn').addEventListener('click', sendCustom);
      $('codNote').textContent = "💵 We'll confirm the price with you before printing. Pay cash on delivery.";
      document.title = 'Print Your Own Design - Fine Graphics';
      updatePrice();
      return;
    }
    $('mainBtn').addEventListener('click', addToCart);
    var id = parseInt(params.get('design'), 10);
    if (!id) { location.href = 'index.html#designs'; return; }
    try {
      var data = await (await fetch('/getDesign/' + id)).json();
      if (!data.success) throw new Error(data.message);
      var d = data.design;
      var src = d.image_data ? 'data:' + d.image_type + ';base64,' + d.image_data : '/assets/placeholder.svg';
      $('designTitle').textContent = d.name;
      $('designThumb').src = src;
      document.title = d.name + ' - Design Your T-Shirt - Fine Graphics';
      useImage(src, d.name, d.id);
    } catch (e) {
      $('designTitle').textContent = 'Design not found';
      $('designSub').innerHTML = 'It may have been removed. <a href="index.html#designs">See all designs</a>';
      $('mainBtn').disabled = true;
    }
  }
  init();
})();
