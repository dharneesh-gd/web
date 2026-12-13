/* Fine Graphics - home page hero + colour swatches */
(function () {
  'use strict';

  // One list of shirt colours, used by the hero mock-up and the customize form.
  var SHIRT_COLORS = [
    { value: 'black', name: 'Black', hex: '#1f1f1f' },
    { value: 'white', name: 'White', hex: '#ffffff' },
    { value: 'blue', name: 'Blue', hex: '#1f5fbf' },
    { value: 'red', name: 'Red', hex: '#c62828' },
    { value: 'green', name: 'Green', hex: '#2e7d32' },
    { value: 'yellow', name: 'Yellow', hex: '#f5c518' },
    { value: 'maroon', name: 'Maroon', hex: '#7b1e2b' },
    { value: 'navy', name: 'Navy', hex: '#1b2a5a' }
  ];
  window.SHIRT_COLORS = SHIRT_COLORS;

  // ---------------- Hero text (editable from the admin panel) ----------------
  function loadHeroSettings() {
    fetch('/getSiteSettings').then(function (r) { return r.json(); }).then(function (res) {
      if (!res || !res.success) return;
      var s = res.settings;
      var map = { heroBadge: s.hero_badge, heroTitle: s.hero_title, heroSubtitle: s.hero_subtitle };
      Object.keys(map).forEach(function (id) {
        var el = document.getElementById(id);
        if (el && map[id]) el.textContent = map[id];   // textContent: never parsed as HTML
      });
    }).catch(function () { /* keep the built-in text */ });
  }

  // ---------------- Best sellers, moving ----------------
  function bsCard(d) {
    var a = document.createElement('a');
    a.className = 'bs-card';
    a.href = 'design.html?design=' + Number(d.id);
    var tile = document.createElement('span');
    tile.className = 'bs-tile';
    var img = document.createElement('img');
    img.alt = d.name;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = d.image_url;
    tile.appendChild(img);
    var name = document.createElement('span');
    name.className = 'bs-name';
    name.textContent = d.name;
    var meta = document.createElement('span');
    meta.className = 'bs-meta';
    meta.textContent = d.rating ? '★ ' + Number(d.rating).toFixed(1) : (d.category || 'Customize it');
    a.appendChild(tile); a.appendChild(name); a.appendChild(meta);
    return a;
  }

  function buildLane(items, dir) {
    var lane = document.createElement('div');
    lane.className = 'bs-lane bs-' + dir;
    var track = document.createElement('div');
    track.className = 'bs-track';
    // two copies back to back so the loop never shows a gap
    for (var copy = 0; copy < 2; copy++) {
      items.forEach(function (d) {
        var c = bsCard(d);
        if (copy) { c.setAttribute('aria-hidden', 'true'); c.tabIndex = -1; }
        track.appendChild(c);
      });
    }
    track.style.setProperty('--bs-duration', Math.max(18, items.length * 5) + 's');
    lane.appendChild(track);
    return lane;
  }

  function loadBestSellers() {
    var lanes = document.getElementById('bsLanes');
    if (!lanes) return;
    (window.fgFetchJSON ? fgFetchJSON('/getBestSellers') : fetch('/getBestSellers').then(function (r) { return r.json(); })).then(function (res) {
      var items = (res && res.designs) || [];
      if (!items.length) { document.getElementById('bestsellers').hidden = true; return; }
      while (items.length < 6) items = items.concat(items);   // enough cards to fill the lane
      var half = Math.ceil(items.length / 2);
      lanes.appendChild(buildLane(items.slice(0, half), 'a'));
      lanes.appendChild(buildLane(items.slice(half).concat(items.slice(0, 1)), 'b'));
    }).catch(function () { document.getElementById('bestsellers').hidden = true; });
  }

  // ---------------- Colour swatches in the customize form ----------------
  window.setTshirtColor = function (value) {
    var hidden = document.getElementById('tshirtColor');
    if (!hidden) return;
    hidden.value = value || '';
    document.querySelectorAll('input[name="tshirtColorChoice"]').forEach(function (r) {
      r.checked = r.value === hidden.value;
    });
    var chosen = SHIRT_COLORS.find(function (c) { return c.value === hidden.value; });
    var label = document.getElementById('colorChosenName');
    if (label) label.textContent = chosen ? '- ' + chosen.name : '';
    hidden.dispatchEvent(new Event('change'));
  };

  function buildColorSwatches() {
    var box = document.getElementById('colorSwatches');
    if (!box) return;
    SHIRT_COLORS.forEach(function (c) {
      var label = document.createElement('label');
      label.className = 'color-swatch';
      label.title = c.name;
      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'tshirtColorChoice';
      input.value = c.value;
      var dot = document.createElement('span');
      dot.className = 'swatch-dot';
      dot.style.setProperty('--swatch', c.hex);
      var name = document.createElement('span');
      name.className = 'swatch-name';
      name.textContent = c.name;
      input.addEventListener('change', function () { if (input.checked) window.setTshirtColor(c.value); });
      label.appendChild(input); label.appendChild(dot); label.appendChild(name);
      box.appendChild(label);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    loadHeroSettings();
    loadBestSellers();
    buildColorSwatches();
  });
})();
