/* Fine Graphics - home page: hero text, moving best sellers, design grid, search, categories, saving designs */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var designs = [], cat = 'All', query = '';
  var SHELF_COLORS = ['#1f1f1f', '#f7f7f5', '#1b2a5a', '#7b1e2b', '#2e7d32', '#1f5fbf'];
  var SHIRT_PATH = 'M40 6L18 14 2 38l18 10 6-8v84h68V40l6 8 18-10-16-24-22-8c-4 10-12 14-20 14S44 16 40 6z';

  function getJSON(url) { return window.fgFetchJSON ? fgFetchJSON(url) : fetch(url).then(function (r) { return r.json(); }); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  // Hero text can be changed from the admin panel (always set as text, never as HTML).
  getJSON('/getSiteSettings').then(function (res) {
    if (!res || !res.success) return;
    var s = res.settings;
    if (s.hero_badge) $('heroBadge').textContent = s.hero_badge;
    if (s.hero_title) $('heroTitle').textContent = s.hero_title;
    if (s.hero_subtitle) $('heroSubtitle').textContent = s.hero_subtitle;
  }).catch(function () {});

  // ---------- best sellers on little shirts ----------
  function shelfItem(d, i, hidden) {
    var a = el('a', 'shelf-item');
    a.href = 'design.html?design=' + Number(d.id);
    if (hidden) { a.setAttribute('aria-hidden', 'true'); a.tabIndex = -1; }
    var tile = el('span', 'shelf-shirt');
    var color = SHELF_COLORS[i % SHELF_COLORS.length];
    tile.innerHTML = '<svg viewBox="0 0 120 128" aria-hidden="true"><path d="' + SHIRT_PATH + '" fill="' + color + '" stroke="rgba(0,0,0,.15)" stroke-width="1.5"/></svg>';
    var img = el('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.src = d.image_url;
    tile.appendChild(img);
    a.appendChild(tile);
    a.appendChild(el('span', 'shelf-name', d.name));
    a.setAttribute('aria-label', d.name);
    return a;
  }
  // Before any designs exist, the shelf shows the shirt colours instead of staying empty.
  function colourShelf() {
    var names = ['Black', 'White', 'Navy', 'Maroon', 'Green', 'Blue'], track = $('shelfTrack');
    for (var copy = 0; copy < 2; copy++) names.forEach(function (n, i) {
      var a = el('a', 'shelf-item'); a.href = 'design.html';
      if (copy) { a.setAttribute('aria-hidden', 'true'); a.tabIndex = -1; }
      var tile = el('span', 'shelf-shirt');
      tile.innerHTML = '<svg viewBox="0 0 120 128" aria-hidden="true"><path d="' + SHIRT_PATH + '" fill="' + SHELF_COLORS[i] + '" stroke="rgba(0,0,0,.15)" stroke-width="1.5"/></svg>';
      a.appendChild(tile); a.appendChild(el('span', 'shelf-name', n));
      track.appendChild(a);
    });
    track.style.setProperty('--shelf-duration', '36s');
  }
  getJSON('/getBestSellers').then(function (res) {
    var items = (res && res.designs) || [];
    if (!items.length) { colourShelf(); return; }
    while (items.length < 8) items = items.concat(items);
    var track = $('shelfTrack');
    for (var copy = 0; copy < 2; copy++) items.forEach(function (d, i) { track.appendChild(shelfItem(d, i, copy === 1 || i >= (res.designs.length))); });
    track.style.setProperty('--shelf-duration', Math.max(24, items.length * 4) + 's');
  }).catch(colourShelf);

  // ---------- saved designs (wishlist) ----------
  function isSaved(name) { return FG.wishlist().some(function (w) { return w.name === name; }); }
  async function toggleSave(d, btn) {
    if (!FG.user()) { location.href = 'login.html?next=' + encodeURIComponent('index.html#designs'); return; }
    var list = FG.wishlist(), saved = isSaved(d.name);
    list = saved ? list.filter(function (w) { return w.name !== d.name; }) : list.concat([{ name: d.name, price: 0, image: d.image_url }]);
    btn.setAttribute('aria-pressed', String(!saved));
    try {
      await FG.sync(null, list);
      FG.toast(saved ? 'Removed from wishlist' : 'Added to wishlist', saved ? null : { href: 'wishlist.html', label: 'View' });
    } catch (e) {
      btn.setAttribute('aria-pressed', String(saved));
      FG.toast(e.message);
    }
  }

  // ---------- grid ----------
  function card(d) {
    var c = el('article', 'dcard');
    var imgBox = el('div', 'dcard-img');
    var img = el('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.width = 300; img.height = 300; img.src = d.image_url;
    imgBox.appendChild(img);
    var body = el('div', 'dcard-body');
    var name = el('a', 'dcard-name', d.name);
    name.href = 'design.html?design=' + Number(d.id);
    var meta = el('div', 'dcard-meta');
    if (d.rating) { meta.appendChild(el('span', 'star', '★ ' + Number(d.rating).toFixed(1))); }
    meta.appendChild(el('span', null, d.category || 'Original'));
    body.appendChild(name); body.appendChild(meta);
    var heart = el('button', 'heart');
    heart.type = 'button';
    heart.setAttribute('aria-label', 'Wishlist ' + d.name);
    heart.setAttribute('aria-pressed', String(isSaved(d.name)));
    heart.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
    heart.addEventListener('click', function () { toggleSave(d, heart); });
    c.appendChild(imgBox); c.appendChild(body); c.appendChild(heart);
    return c;
  }
  function render() {
    var q = query.trim().toLowerCase();
    var list = designs.filter(function (d) {
      if (cat !== 'All' && (d.category || 'Other') !== cat) return false;
      if (!q) return true;
      return (d.name + ' ' + (d.category || '') + ' ' + (d.tags || '')).toLowerCase().indexOf(q) >= 0;
    });
    var grid = $('grid');
    grid.textContent = '';
    grid.setAttribute('aria-busy', 'false');
    $('count').textContent = list.length + (list.length === 1 ? ' design' : ' designs');
    if (!list.length) {
      var empty = el('div', 'empty');
      empty.style.gridColumn = '1 / -1';
      empty.appendChild(el('p', null, designs.length ? 'No designs match that search.' : 'New designs are coming soon.'));
      var a = el('a', 'btn btn-light', 'Upload your own'); a.href = 'design.html';
      empty.appendChild(a);
      grid.appendChild(empty);
      return;
    }
    var frag = document.createDocumentFragment();
    list.forEach(function (d) { frag.appendChild(card(d)); });
    grid.appendChild(frag);
  }
  function renderCats() {
    var cats = ['All'];
    designs.forEach(function (d) { var c = d.category || 'Other'; if (cats.indexOf(c) < 0) cats.push(c); });
    var box = $('cats');
    box.textContent = '';
    box.hidden = cats.length < 3;
    cats.forEach(function (c) {
      var b = el('button', 'chip', c);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(c === cat));
      b.addEventListener('click', function () {
        cat = c;
        box.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-selected', String(x === b)); });
        render();
      });
      box.appendChild(b);
    });
  }
  function skeleton() {
    var grid = $('grid');
    for (var i = 0; i < 8; i++) grid.appendChild(el('div', 'skeleton skeleton-card'));
  }
  async function load() {
    skeleton();
    try {
      var res = await getJSON('/getDesigns');
      if (!res.success) throw new Error();
      designs = res.designs || [];
      renderCats();
      render();
    } catch (e) {
      var grid = $('grid');
      grid.textContent = '';
      var box = el('div', 'empty');
      box.style.gridColumn = '1 / -1';
      box.appendChild(el('p', null, "Designs didn't load. Check your connection."));
      var retry = el('button', 'btn btn-light', 'Try again'); retry.type = 'button';
      retry.addEventListener('click', function () { grid.textContent = ''; load(); });
      box.appendChild(retry);
      grid.appendChild(box);
    }
  }
  var t;
  $('search').addEventListener('input', function () { query = this.value; clearTimeout(t); t = setTimeout(render, 120); });
  document.addEventListener('fg:data', function () {
    document.querySelectorAll('.dcard .heart').forEach(function (h) {
      var n = h.getAttribute('aria-label').replace(/^Wishlist /, '');
      h.setAttribute('aria-pressed', String(isSaved(n)));
    });
  });
  load();
  if (window.FG) FG.pull(); else document.addEventListener('DOMContentLoaded', function () { FG.pull(); });
})();
