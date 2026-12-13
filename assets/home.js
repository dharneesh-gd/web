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

  // ---------------- Hero shirt mock-up ----------------
  var heroIndex = 0;
  var heroTimer = null;
  var userPicked = false;

  function setHeroColor(index) {
    heroIndex = index;
    var c = SHIRT_COLORS[index];
    var visual = document.getElementById('heroShirt');
    if (visual) visual.style.setProperty('--shirt-color', c.hex);
    document.querySelectorAll('.hero-swatch').forEach(function (b, i) {
      b.setAttribute('aria-pressed', i === index ? 'true' : 'false');
    });
    // Light shirts need a dark fallback logo
    var fb = document.querySelector('.hero-print-fallback');
    if (fb) fb.style.color = (c.value === 'white' || c.value === 'yellow') ? '#4b2f8f' : '#ffd700';
  }

  function buildHeroSwatches() {
    var box = document.getElementById('heroSwatches');
    if (!box) return;
    SHIRT_COLORS.forEach(function (c, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'hero-swatch';
      b.style.setProperty('--swatch', c.hex);
      b.setAttribute('aria-label', 'Show ' + c.name + ' T-shirt');
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', function () { userPicked = true; stopCycle(); setHeroColor(i); });
      box.appendChild(b);
    });
    setHeroColor(0);
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce) heroTimer = setInterval(function () {
      if (!userPicked && !document.hidden) setHeroColor((heroIndex + 1) % SHIRT_COLORS.length);
    }, 2600);
  }
  function stopCycle() { if (heroTimer) { clearInterval(heroTimer); heroTimer = null; } }

  // Show the newest design on the hero shirt. The image is loaded off-screen
  // first and only swapped in once ready, so nothing flashes.
  window.setHeroDesign = function (designs) {
    var img = document.getElementById('heroPrint');
    if (!img || !designs || !designs.length) return;
    var d = designs.find(function (x) { return x.image_data && x.image_type; });
    if (!d) return;
    var src = 'data:' + d.image_type + ';base64,' + d.image_data;
    var pre = new Image();
    pre.onload = function () { img.src = src; img.alt = ''; img.classList.add('is-ready'); };
    pre.src = src;
  };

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
    buildHeroSwatches();
    buildColorSwatches();
  });
})();
