/*
 * Fine Graphics - text art for T-shirts: straight, arcs, circle and badge text,
 * drawn on a canvas so what the customer sees is exactly what gets printed.
 */
(function () {
  'use strict';

  var FONTS = [
    { id: 'inter', label: 'Classic', family: 'FG Inter', weight: 800 },
    { id: 'anton', label: 'Tall', family: 'FG Anton', weight: 400 },
    { id: 'archivo', label: 'Heavy', family: 'FG Archivo', weight: 400 },
    { id: 'montserrat', label: 'Modern', family: 'FG Montserrat', weight: 800 },
    { id: 'bitter', label: 'Slab', family: 'FG Bitter', weight: 700 },
    { id: 'crimson', label: 'Serif', family: 'FG Crimson', weight: 700 },
    { id: 'lora', label: 'Elegant', family: 'FG Lora', weight: 600, italic: true },
    { id: 'comic', label: 'Fun', family: 'FG Comic', weight: 700 }
  ];
  var STYLES = [
    { id: 'straight', label: 'Straight' },
    { id: 'arcUp', label: 'Arc up' },
    { id: 'arcDown', label: 'Arc down' },
    { id: 'circle', label: 'Circle' },
    { id: 'badge', label: 'Badge' }
  ];
  var DEFAULT = { text: 'YOUR TEXT', center: '10', style: 'straight', font: 'inter', color: '#ffffff', outline: 0,
                  outlineColor: '#1c1730', shadow: false, spacing: 4, bend: 50, ring: true };

  function font(id) { for (var i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i]; return FONTS[0]; }
  function fontCSS(f, size) { return (f.italic ? 'italic ' : '') + f.weight + ' ' + size + 'px "' + f.family + '", system-ui, sans-serif'; }
  function clean(t) {
    var o = {};
    for (var k in DEFAULT) o[k] = t[k] != null ? t[k] : DEFAULT[k];
    o.text = String(o.text || '').replace(/[\u0000-\u001f]/g, '').slice(0, 40);
    o.center = String(o.center || '').replace(/[\u0000-\u001f]/g, '').slice(0, 8);
    o.outline = Math.max(0, Math.min(2, Number(o.outline) || 0));
    o.spacing = Math.max(-5, Math.min(40, Number(o.spacing) || 0));
    o.bend = Math.max(10, Math.min(100, Number(o.bend) || 50));
    if (!/^#[0-9a-f]{6}$/i.test(o.color)) o.color = DEFAULT.color;
    if (!/^#[0-9a-f]{6}$/i.test(o.outlineColor)) o.outlineColor = DEFAULT.outlineColor;
    return o;
  }

  var loaded = {};
  function ensureFont(id) {
    var f = font(id);
    if (loaded[f.id] || !document.fonts || !document.fonts.load) return Promise.resolve();
    return document.fonts.load(fontCSS(f, 100), 'AZ09').then(function () { loaded[f.id] = true; }).catch(function () {});
  }

  /* Work out where every letter goes (at font size F) and the box around it all. */
  function layout(t, F, ctx) {
    var f = font(t.font);
    ctx.font = fontCSS(f, F);
    var chars = Array.from(t.text || ' ');
    var sp = t.spacing / 100 * F;
    var widths = chars.map(function (c) { return ctx.measureText(c).width; });
    var total = widths.reduce(function (a, b) { return a + b; }, 0) + sp * Math.max(0, chars.length - 1);
    var asc = F * 0.78, desc = F * 0.24;
    var glyphs = [], extras = [];
    var style = t.style;

    if (style === 'straight') {
      var x = -total / 2;
      chars.forEach(function (c, i) { glyphs.push({ c: c, x: x + widths[i] / 2, y: asc / 2 - desc / 2, r: 0, w: widths[i] }); x += widths[i] + sp; });
    } else {
      var circle = style === 'circle' || style === 'badge';
      var A = circle ? Math.PI * 2 : t.bend / 100 * Math.PI * 1.25;
      var r = Math.max(total / A, F * (circle ? 1.1 : 0.8));
      if (circle) A = (total + sp) / r;
      var off = 0;
      chars.forEach(function (c, i) {
        var mid = (off + widths[i] / 2) / r;   // angle along the arc to this letter's middle
        off += widths[i] + sp;
        if (style === 'arcDown') {
          var phi = A / 2 - mid;
          glyphs.push({ c: c, x: -r * Math.sin(phi), y: r * Math.cos(phi) - r, r: phi, w: widths[i] });
        } else {
          var th = (circle ? 0 : -A / 2) + mid - (circle ? (total + sp) / r / 2 : 0);
          glyphs.push({ c: c, x: r * Math.sin(th), y: -r * Math.cos(th) + (circle ? 0 : r), r: th, w: widths[i] });
        }
      });
      if (circle) {
        if (t.ring) {
          extras.push({ ring: r + asc + F * 0.22, lw: F * 0.07 });
          extras.push({ ring: r - desc - F * 0.12, lw: F * 0.05 });
        }
        if (style === 'badge' && t.center) {
          var inner = Math.max(F * 0.6, r - desc - F * 0.3);
          ctx.font = fontCSS(f, 100);
          var cw = ctx.measureText(t.center).width / 100;
          var cs = Math.min(inner * 1.25, (inner * 1.5) / Math.max(cw, 0.5));
          extras.push({ center: t.center, size: cs });
        }
        extras.push({ bound: r + asc + F * 0.3 });
      }
    }
    // bounding box
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function add(x, y) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    glyphs.forEach(function (g) {
      var cs = Math.cos(g.r), sn = Math.sin(g.r);
      [[-g.w / 2, -asc], [g.w / 2, -asc], [-g.w / 2, desc], [g.w / 2, desc]].forEach(function (p) {
        add(g.x + p[0] * cs - p[1] * sn, g.y + p[0] * sn + p[1] * cs);
      });
    });
    extras.forEach(function (e) { var b = e.bound || e.ring; if (b) { add(-b, -b); add(b, b); } });
    if (!isFinite(minX)) { minX = minY = -F / 2; maxX = maxY = F / 2; }
    var pad = F * 0.08 + (t.outline ? F * 0.05 * t.outline : 0) + (t.shadow ? F * 0.1 : 0);
    return { glyphs: glyphs, extras: extras, f: f, asc: asc, desc: desc,
             minX: minX - pad, minY: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
  }

  /* Draw the text art so its width is `widthPx` pixels. Returns a canvas. */
  function render(input, widthPx) {
    var t = clean(input);
    var probe = document.createElement('canvas').getContext('2d');
    var base = layout(t, 100, probe);
    var F = 100 * Math.max(0.05, widthPx / base.w);
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    var L = layout(t, F, ctx);
    canvas.width = Math.max(1, Math.round(L.w));
    canvas.height = Math.max(1, Math.round(L.h));
    ctx.translate(-L.minX, -L.minY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    var ow = t.outline ? F * 0.045 * t.outline : 0;

    function paint(stroke) {
      L.extras.forEach(function (e) {
        if (e.ring) {
          ctx.beginPath(); ctx.arc(0, 0, e.ring, 0, Math.PI * 2);
          ctx.lineWidth = e.lw + (stroke ? ow * 2 : 0);
          ctx.strokeStyle = stroke ? t.outlineColor : t.color; ctx.stroke();
        }
      });
      L.glyphs.forEach(function (g) {
        ctx.save(); ctx.translate(g.x, g.y); ctx.rotate(g.r);
        ctx.font = fontCSS(L.f, F);
        if (stroke) { ctx.lineWidth = ow * 2; ctx.strokeStyle = t.outlineColor; ctx.strokeText(g.c, 0, 0); }
        else { ctx.fillStyle = t.color; ctx.fillText(g.c, 0, 0); }
        ctx.restore();
      });
      L.extras.forEach(function (e) {
        if (!e.center) return;
        ctx.font = fontCSS(L.f, e.size);
        ctx.textBaseline = 'middle';
        if (stroke) { ctx.lineWidth = ow * 2 * (e.size / F); ctx.strokeStyle = t.outlineColor; ctx.strokeText(e.center, 0, e.size * 0.04); }
        else { ctx.fillStyle = t.color; ctx.fillText(e.center, 0, e.size * 0.04); }
        ctx.textBaseline = 'alphabetic';
      });
    }
    if (t.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.38)'; ctx.shadowBlur = F * 0.08; ctx.shadowOffsetX = F * 0.03; ctx.shadowOffsetY = F * 0.05;
    }
    if (ow) { paint(true); ctx.shadowColor = 'transparent'; }
    paint(false);
    return canvas;
  }

  /* Height ÷ width of the finished art (for sizing on the shirt). */
  function aspect(input) {
    var t = clean(input), L = layout(t, 100, document.createElement('canvas').getContext('2d'));
    return L.h / L.w;
  }

  window.FGText = { FONTS: FONTS, STYLES: STYLES, DEFAULT: DEFAULT, clean: clean, render: render, aspect: aspect, ensureFont: ensureFont };
})();
