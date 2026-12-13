/*
 * Fine Graphics - T-shirt drawing shared by the designer, the orders page and the admin panel.
 * The shirt is drawn as SVG (viewBox 400 x 440) so it stays sharp on every screen.
 * Print area: 30 cm wide x 40 cm tall, at x=120..280, y=105..318.3 in shirt units.
 */
(function () {
  'use strict';

  var COLORS = [
    { value: 'black', name: 'Black', hex: '#1f1f1f' },
    { value: 'white', name: 'White', hex: '#f7f7f5' },
    { value: 'blue', name: 'Blue', hex: '#1f5fbf' },
    { value: 'red', name: 'Red', hex: '#c62828' },
    { value: 'green', name: 'Green', hex: '#2e7d32' },
    { value: 'yellow', name: 'Yellow', hex: '#f5c518' },
    { value: 'maroon', name: 'Maroon', hex: '#7b1e2b' },
    { value: 'navy', name: 'Navy', hex: '#1b2a5a' }
  ];
  var PRINT = { xPct: 30, yPct: 23.86, wPct: 40, hPct: 48.48, wCm: 30, hCm: 40 };
  var uid = 0;

  function colorHex(value) {
    var c = COLORS.find(function (x) { return x.value === String(value || '').toLowerCase(); });
    return c ? c.hex : COLORS[0].hex;
  }
  function isLight(value) { return value === 'white' || value === 'yellow'; }

  function neckPath(fit, neck, side) {
    var l = fit === 'female' ? 156 : 150, r = 400 - l;
    if (side === 'back') return 'C ' + (r - 12) + ' 42 220 48 200 48 C 180 48 ' + (l + 12) + ' 42 ' + l + ' 30';
    if (neck === 'v-neck') return 'C ' + (r - 6) + ' 50 214 80 200 104 C 186 80 ' + (l + 6) + ' 50 ' + l + ' 30';
    return 'C ' + (r - 10) + ' 62 222 78 200 78 C 178 78 ' + (l + 10) + ' 62 ' + l + ' 30';
  }

  function bodyPath(fit, neck, side) {
    var n = neckPath(fit, neck, side);
    if (fit === 'female') {
      return 'M 156 30 L 108 46 L 34 104 L 68 180 L 112 162 C 104 220 102 260 110 300 C 114 340 110 380 108 420 ' +
             'L 292 420 C 290 380 286 340 290 300 C 298 260 296 220 288 162 L 332 180 L 366 104 L 292 46 L 244 30 ' + n + ' Z';
    }
    return 'M 150 30 L 98 46 L 20 104 L 58 186 L 104 164 L 104 420 L 296 420 L 296 164 L 342 186 L 380 104 L 302 46 L 250 30 ' + n + ' Z';
  }

  function collarShapes(type, side) {
    if (side === 'back' || (type !== 'polo' && type !== 'collar')) return '';
    var flaps = '<path d="M 150 30 C 160 58 176 72 198 80 L 170 106 C 156 86 146 60 150 30 Z" style="fill:var(--shirt)" stroke="rgba(0,0,0,0.25)" stroke-width="1.5"/>' +
                '<path d="M 250 30 C 240 58 224 72 202 80 L 230 106 C 244 86 254 60 250 30 Z" style="fill:var(--shirt)" stroke="rgba(0,0,0,0.25)" stroke-width="1.5"/>';
    var placket = type === 'polo'
      ? '<rect x="192" y="80" width="16" height="74" rx="2" fill="rgba(0,0,0,0.08)" stroke="rgba(0,0,0,0.18)"/>' +
        '<circle cx="200" cy="98" r="3" fill="rgba(255,255,255,0.75)" stroke="rgba(0,0,0,0.3)"/>' +
        '<circle cx="200" cy="126" r="3" fill="rgba(255,255,255,0.75)" stroke="rgba(0,0,0,0.3)"/>'
      : '';
    return placket + flaps;
  }

  /* Base layer: the coloured shirt. */
  function baseSVG(opts) {
    var d = bodyPath(opts.fit, opts.type, opts.side);
    var l = opts.fit === 'female' ? 156 : 150, r = 400 - l;
    // Inside of the back of the shirt, seen through the front neck opening
    var inner = opts.side === 'back' ? '' :
      'M ' + l + ' 30 C ' + (l + 12) + ' 40 180 46 200 46 C 220 46 ' + (r - 12) + ' 40 ' + r + ' 30 ' +
      neckPath(opts.fit, opts.type, 'front') + ' Z';
    return '<svg class="shirt-base" viewBox="0 0 400 440" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      (inner ? '<path class="shirt-body" d="' + inner + '"/><path d="' + inner + '" fill="#000" fill-opacity="0.38"/>' : '') +
      '<path class="shirt-body" d="' + d + '" stroke="rgba(30,20,60,0.28)" stroke-width="1.5" stroke-linejoin="round"/>' +
      '</svg>';
  }

  /* Shade layer: drawn ABOVE the print so folds and shadows fall across it, like real fabric. */
  function shadeSVG(opts) {
    var id = 'fg' + (++uid);
    var d = bodyPath(opts.fit, opts.type, opts.side);
    var l = opts.fit === 'female' ? 156 : 150, r = 400 - l;
    var neckLine = 'M ' + r + ' 30 ' + neckPath(opts.fit, opts.type, opts.side);
    return '<svg class="shirt-shade" viewBox="0 0 400 440" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<clipPath id="' + id + 'c"><path d="' + d + '"/></clipPath>' +
        '<linearGradient id="' + id + 's" x1="0" x2="1" y1="0" y2="0">' +
          '<stop offset="0" stop-color="#000" stop-opacity="0.34"/><stop offset="0.16" stop-color="#000" stop-opacity="0.1"/>' +
          '<stop offset="0.3" stop-color="#000" stop-opacity="0"/><stop offset="0.7" stop-color="#000" stop-opacity="0"/>' +
          '<stop offset="0.84" stop-color="#000" stop-opacity="0.1"/><stop offset="1" stop-color="#000" stop-opacity="0.34"/>' +
        '</linearGradient>' +
        '<radialGradient id="' + id + 'h" cx="0.5" cy="0.38" r="0.45">' +
          '<stop offset="0" stop-color="#fff" stop-opacity="0.16"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.06"/>' +
          '<stop offset="1" stop-color="#fff" stop-opacity="0"/>' +
        '</radialGradient>' +
        '<filter id="' + id + 'b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter>' +
        '<filter id="' + id + 'n"><feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="2" seed="4"/>' +
          '<feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.05 0"/></filter>' +
      '</defs>' +
      '<g clip-path="url(#' + id + 'c)">' +
        '<rect width="400" height="440" fill="url(#' + id + 's)" style="mix-blend-mode:multiply"/>' +
        '<rect width="400" height="440" fill="url(#' + id + 'h)" style="mix-blend-mode:screen"/>' +
        '<rect width="400" height="440" filter="url(#' + id + 'n)"/>' +
        '<g filter="url(#' + id + 'b)" stroke="#000" stroke-opacity="0.16" fill="none" stroke-width="7" stroke-linecap="round" style="mix-blend-mode:multiply">' +
          '<path d="M 116 190 C 150 236 164 300 150 390"/><path d="M 284 190 C 250 236 236 300 250 390"/>' +
          '<path d="M 170 400 C 190 380 214 382 232 404"/><path d="M 60 120 C 80 140 92 160 98 178"/><path d="M 340 120 C 320 140 308 160 302 178"/>' +
        '</g>' +
        '<g stroke="#fff" stroke-opacity="0.12" fill="none" stroke-width="5" stroke-linecap="round" filter="url(#' + id + 'b)">' +
          '<path d="M 136 210 C 168 250 178 310 168 380"/><path d="M 264 210 C 232 250 222 310 232 380"/>' +
        '</g>' +
        '<path d="' + neckLine + '" fill="none" stroke="#000" stroke-opacity="0.22" stroke-width="9"/>' +
        '<path d="M 104 410 L 296 410" stroke="#000" stroke-opacity="0.14" stroke-width="2" fill="none"/>' +
      '</g>' +
      collarShapes(opts.type, opts.side) +
      '</svg>';
  }

  /* Small static preview for order lists and the admin panel. */
  function mini(container, item, imgSrc, width, forceSide) {
    width = width || 120;
    var mainSide = String(item.design_side || 'front').toLowerCase() === 'back' ? 'back' : 'front';
    var side = forceSide || mainSide;
    var p = side + '_';
    var isSecond = side !== mainSide;
    var wMm = Number(item[p + 'width']) || (Number(isSecond ? item.second_design_width : item.design_width) || 0) * 10;
    var hMm = Number(item[p + 'height']) || (Number(isSecond ? item.second_design_height : item.design_height) || 0) * 10;
    var cx = item[p + 'position_x'] != null ? Number(item[p + 'position_x']) : 50;
    var cy = item[p + 'position_y'] != null ? Number(item[p + 'position_y']) : 35;
    var rot = Number(item[p + 'rotation']) || 0;
    var color = String(item.tshirt_color || 'black').toLowerCase();
    var opts = { fit: item.gender === 'female' ? 'female' : 'male', type: item.tshirt_type || 'round-neck', side: side };

    var box = document.createElement('div');
    box.style.cssText = 'position:relative;width:' + width + 'px;aspect-ratio:400/440;flex:0 0 auto;';
    box.style.setProperty('--shirt', colorHex(color));
    box.title = (side === 'back' ? 'Back' : 'Front') + ' print';
    box.innerHTML = baseSVG(opts).replace('<svg ', '<svg style="position:absolute;inset:0;width:100%;height:100%" ') +
      '<div style="position:absolute;left:' + PRINT.xPct + '%;top:' + PRINT.yPct + '%;width:' + PRINT.wPct + '%;height:' + PRINT.hPct + '%"></div>' +
      shadeSVG(opts).replace('<svg ', '<svg style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none" ');
    box.querySelectorAll('.shirt-body').forEach(function (p) { p.style.fill = colorHex(color); });
    if (imgSrc && wMm > 0 && hMm > 0) {
      var img = document.createElement('img');
      img.alt = '';
      img.src = imgSrc;
      img.style.cssText = 'position:absolute;left:' + cx + '%;top:' + cy + '%;width:' + (wMm / 300 * 100) + '%;height:' +
        (hMm / 400 * 100) + '%;transform:translate(-50%,-50%) rotate(' + rot + 'deg);object-fit:fill;';
      box.children[1].appendChild(img);
    }
    var tag = document.createElement('span');
    tag.textContent = side === 'back' ? 'BACK' : 'FRONT';
    tag.style.cssText = 'position:absolute;right:0;bottom:0;font-size:9px;font-weight:700;letter-spacing:.04em;' +
      'background:rgba(43,37,64,.8);color:#fff;padding:1px 5px;border-radius:4px;';
    box.appendChild(tag);
    container.appendChild(box);
    return box;
  }

  /* Front and back side by side when the shirt has a design on both. */
  function minis(container, item, mainSrc, secondSrc, width) {
    var mainSide = String(item.design_side || 'front').toLowerCase() === 'back' ? 'back' : 'front';
    var wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;gap:6px;align-items:flex-start;';
    container.appendChild(wrap);
    var both = item.second_design_name && secondSrc;
    var w = both ? Math.round((width || 120) * 0.62) : width;
    mini(wrap, item, mainSrc, w, mainSide);
    if (both) mini(wrap, item, secondSrc, w, mainSide === 'front' ? 'back' : 'front');
    return wrap;
  }

  window.FGShirt = { COLORS: COLORS, PRINT: PRINT, colorHex: colorHex, isLight: isLight,
                     baseSVG: baseSVG, shadeSVG: shadeSVG, mini: mini, minis: minis };
})();
