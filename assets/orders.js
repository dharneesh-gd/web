/* Fine Graphics - My orders: progress, tracking, reviews */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var user = FG.requireLogin();
  if (!user) return;
  var params = new URLSearchParams(location.search);
  var myReviews = {};
  var STEPS = ['Ordered', 'Printing', 'Shipped', 'Delivered'];
  var STEP_AT = { Ordered: 0, Pending: 0, Processing: 1, Shipped: 2, Completed: 3 };
  var BADGE = { Completed: ['Delivered', 'ok'], Shipped: ['Shipped', ''], Processing: ['Printing', ''], Cancelled: ['Cancelled', 'bad'] };

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function fmtDate(s) {
    var d = new Date(String(s || '').replace(' ', 'T'));
    return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function track(status) {
    var at = STEP_AT[status] != null ? STEP_AT[status] : 0;
    var ol = el('ol', 'track');
    ol.setAttribute('aria-label', 'Progress: ' + STEPS[at]);
    var bar = el('span', 'bar'); bar.style.width = (at / 3 * 75) + '%';
    ol.appendChild(bar);
    STEPS.forEach(function (s, i) {
      var li = el('li', i < at || (i === 3 && at === 3) ? 'done' : i === at ? 'now' : '');
      li.appendChild(el('i'));
      li.appendChild(el('span', null, s));
      ol.appendChild(li);
    });
    return ol;
  }

  function orderCard(o) {
    var c = el('article', 'card order');
    var top = el('div', 'order-top');
    var id = el('div');
    id.appendChild(el('div', 'order-id code', '#' + o.order_id));
    id.appendChild(el('div', 'order-date', fmtDate(o.date)));
    var b = BADGE[o.status] || ['Order placed', 'new'];
    top.appendChild(id); top.appendChild(el('span', 'badge ' + b[1], b[0]));
    c.appendChild(top);

    var items = el('div', 'order-items');
    o.items.forEach(function (it) {
      var row = el('div', 'order-item');
      var shirts = el('div', 'line-shirts');
      if (window.FGShirt) FGShirt.minis(shirts, it, it.image, it.second_image, 72);
      var info = el('div');
      info.appendChild(el('strong', null, it.name));
      var meta = FG.itemMeta(it).join(' · ');
      info.appendChild(el('span', 'line-meta', meta + (it.quantity > 1 ? ' · ×' + it.quantity : '')));
      if (o.status === 'Completed' && !it.is_custom) {
        var rated = myReviews[it.name];
        var rb = el('button', 'btn btn-light btn-sm', rated ? '★ ' + rated + ' · Edit review' : 'Rate this');
        rb.type = 'button';
        rb.addEventListener('click', function () { openReview(it.name); });
        var holder = el('div', 'order-review'); holder.appendChild(rb);
        info.appendChild(holder);
      }
      row.appendChild(shirts); row.appendChild(info);
      items.appendChild(row);
    });
    c.appendChild(items);

    if (o.status === 'Cancelled') {
      c.appendChild(el('p', 'notice bad', 'This order was cancelled. Call or WhatsApp us if this is a mistake.'));
    } else {
      c.appendChild(track(o.status));
      if (o.status !== 'Completed' && shopSettings) {
        var start = new Date(String(o.date || '').replace(' ', 'T'));
        if (!isNaN(start)) c.appendChild(el('p', 'ship-line', 'Expected ' + FG.deliveryRange(start, shopSettings)));
      }
      if (o.courier || o.tracking_number) {
        var s = el('p', 'ship-line');
        s.appendChild(document.createTextNode((o.courier || 'Courier') + ' · '));
        s.appendChild(el('strong', 'code', o.tracking_number || 'Tracking number soon'));
        c.appendChild(s);
      }
    }
    var foot = el('div', 'order-foot');
    foot.appendChild(el('span', 'small muted', 'Cash on delivery'));
    foot.appendChild(el('strong', 'num', FG.money(o.total)));
    c.appendChild(foot);
    return c;
  }

  // ---------- review sheet ----------
  var reviewFor = '', stars = 0, photo = '';
  function setStars(n) {
    stars = n;
    $('stars').querySelectorAll('button').forEach(function (b, i) { b.classList.toggle('on', i < n); b.setAttribute('aria-pressed', String(i < n)); });
  }
  function openReview(name) {
    reviewFor = name; photo = '';
    $('reviewName').textContent = name;
    $('reviewText').value = '';
    $('photoPreview').hidden = true;
    $('reviewMsg').hidden = true;
    setStars(myReviews[name] || 0);
    $('reviewSheet').hidden = false;
    document.documentElement.classList.add('no-scroll');
    $('stars').querySelector('button').focus();
  }
  function closeReview() { $('reviewSheet').hidden = true; document.documentElement.classList.remove('no-scroll'); }
  for (var i = 1; i <= 5; i++) {
    (function (n) {
      var b = el('button', null, '★'); b.type = 'button'; b.setAttribute('aria-label', n + ' star' + (n > 1 ? 's' : ''));
      b.addEventListener('click', function () { setStars(n); });
      $('stars').appendChild(b);
    })(i);
  }
  $('reviewClose').addEventListener('click', closeReview);
  $('reviewSheet').addEventListener('click', function (e) { if (e.target === this) closeReview(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('reviewSheet').hidden) closeReview(); });
  $('photoInput').addEventListener('change', function () {
    var f = this.files && this.files[0];
    this.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { FG.toast('Choose a JPG, PNG or WEBP photo'); return; }
    var r = new FileReader();
    r.onload = function () {
      var img = new Image();
      img.onload = function () {
        var s = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
        var cv = document.createElement('canvas');
        cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        photo = cv.toDataURL('image/jpeg', 0.82);
        $('photoPreview').src = photo; $('photoPreview').hidden = false;
      };
      img.src = r.result;
    };
    r.readAsDataURL(f);
  });
  $('reviewForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var msg = $('reviewMsg');
    if (!stars) { msg.textContent = 'Choose 1 to 5 stars.'; msg.className = 'notice bad'; msg.hidden = false; return; }
    var btn = $('reviewSubmit');
    FG.busy(btn, true, 'Sending');
    try {
      var res = await fetch('/addReview', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ design_name: reviewFor, rating: stars, comment: $('reviewText').value, photo: photo }) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.success) throw new Error(data.message || 'Could not send your review.');
      myReviews[reviewFor] = stars;
      closeReview();
      FG.toast('Thanks for your review');
      load();
    } catch (err) {
      msg.textContent = err.message; msg.className = 'notice bad'; msg.hidden = false;
    } finally { FG.busy(btn, false); }
  });

  var shopSettings = null;
  async function load() {
    var list = $('orders');
    try {
      shopSettings = await FG.settings();
      var reviews = fetch('/myReviews').then(function (r) { return r.json(); }).catch(function () { return {}; });
      var data = window.fgFetchJSON ? await fgFetchJSON('/getOrders/' + encodeURIComponent(user.username))
                                    : await (await fetch('/getOrders/' + encodeURIComponent(user.username))).json();
      myReviews = ((await reviews) || {}).reviews || {};
      list.textContent = '';
      list.setAttribute('aria-busy', 'false');
      var orders = data.orders || [];
      $('empty').hidden = orders.length > 0;
      orders.forEach(function (o) { list.appendChild(orderCard(o)); });
    } catch (e) {
      list.textContent = '';
      var p = el('div', 'empty');
      p.appendChild(el('p', null, "Orders didn't load. Check your connection."));
      var b = el('button', 'btn btn-light', 'Try again'); b.type = 'button'; b.addEventListener('click', load);
      p.appendChild(b);
      list.appendChild(p);
    }
  }

  var placed = params.get('placed');
  if (placed) {
    $('placedId').textContent = '#' + placed;
    $('placed').hidden = false;
    history.replaceState(null, '', 'orders.html');
  }
  load();
})();
