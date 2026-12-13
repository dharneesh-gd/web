/*
 * Fine Graphics - shared frame (header, phone tab bar, footer) and small helpers
 * used by every customer page: FG.user(), FG.cart(), FG.saveCart(), FG.toast(), FG.money().
 */
(function () {
  'use strict';

  var PHONE = '+91 98437 65564', PHONE_RAW = '919843765564', EMAIL = 'finegps@gmail.com';
  var page = (location.pathname.split('/').pop() || 'index').replace('.html', '') || 'index';
  if (page === 'pay') page = 'checkout';

  function esc(v) { return window.escapeHTML ? escapeHTML(v) : String(v == null ? '' : v); }
  function user() { try { return JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (e) { return null; } }
  function readList(key) { try { var v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function cart() { var u = user(); return u ? readList('cart_' + u.username) : []; }
  function wishlist() { var u = user(); return u ? readList('wishlist_' + u.username) : []; }
  function count(list) { return list.reduce(function (n, i) { return n + (Number(i.quantity) || 1); }, 0); }
  function money(n) {
    n = Math.round(Number(n || 0) * 100) / 100;
    var d = n % 1 ? 2 : 0;
    return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  // Save cart and/or wishlist on the server, then locally. Pass null to leave one untouched.
  async function sync(newCart, newWish) {
    var u = user();
    if (!u) throw new Error('Please log in first.');
    var res = await fetch('/syncUserData', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: u.username, cart: newCart, wishlist: newWish }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok || !data.success) throw new Error(data.message || 'Could not save. Please try again.');
    if (newCart) localStorage.setItem('cart_' + u.username, JSON.stringify(newCart));
    if (newWish) localStorage.setItem('wishlist_' + u.username, JSON.stringify(newWish));
    refreshCounts();
    return data;
  }
  // Pull the latest cart + wishlist from the server (another phone may have changed them).
  async function pull() {
    var u = user();
    if (!u) return;
    try {
      var res = await fetch('/getUserData/' + encodeURIComponent(u.username));
      if (!res.ok) return;
      var data = await res.json();
      if (!data.success) return;
      localStorage.setItem('cart_' + u.username, JSON.stringify(data.cart || []));
      localStorage.setItem('wishlist_' + u.username, JSON.stringify(data.wishlist || []));
      refreshCounts();
      document.dispatchEvent(new CustomEvent('fg:data'));
    } catch (e) { /* offline: keep local copy */ }
  }

  var toastEl, toastTimer;
  function toast(text, link) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; toastEl.setAttribute('role', 'status'); document.body.appendChild(toastEl); }
    toastEl.textContent = text;
    if (link) { var a = document.createElement('a'); a.href = link.href; a.textContent = link.label; toastEl.appendChild(a); }
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 3200);
  }
  function busy(btn, on, label) {
    if (on) {
      btn.dataset.label = btn.textContent; btn.disabled = true;
      btn.innerHTML = '<span class="spin" aria-hidden="true"></span>' + esc(label || 'Please wait');
    } else { btn.disabled = false; if (btn.dataset.label) btn.textContent = btn.dataset.label; }
  }
  function requireLogin() {
    if (user()) return user();
    location.replace('login.html?next=' + encodeURIComponent(location.pathname.replace(/^\//, '') + location.search));
    return null;
  }

  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  // "Black · M · Round neck" and "Front 20×20 cm · Back 26×16 cm" for a cart or order item
  function itemMeta(it) {
    var style = { 'round-neck': 'Round neck', 'v-neck': 'V-neck', polo: 'Polo', collar: 'Collar' }[it.tshirt_type] || cap(it.tshirt_type);
    var bits = [cap(it.tshirt_color), it.tshirt_size, style].filter(Boolean).join(' · ');
    var main = cap(it.design_side || 'front'), other = main === 'Front' ? 'Back' : 'Front';
    var prints = main + ' ' + it.design_width + '×' + it.design_height + ' cm';
    if (it.second_design_name) prints += ' · ' + other + ' ' + it.second_design_width + '×' + it.second_design_height + ' cm';
    return [bits, prints];
  }
  function isUpload(it) { return /^\/artwork\//.test(it.image || '') || /^\/artwork\//.test(it.second_image || ''); }

  // "Thu 18 Dec – Sun 21 Dec" from a start date and the shop's delivery days
  var settingsPromise = null;
  function settings() {
    if (!settingsPromise) settingsPromise = fetch('/getSiteSettings').then(function (r) { return r.json(); })
      .then(function (d) { return (d && d.settings) || {}; }).catch(function () { return {}; });
    return settingsPromise;
  }
  function deliveryRange(from, s) {
    var lo = parseInt(s.delivery_min_days, 10) || 4, hi = parseInt(s.delivery_max_days, 10) || 7;
    function add(d) { var x = new Date(from.getTime()); x.setDate(x.getDate() + d); return x.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); }
    return lo === hi ? add(lo) : add(lo) + ' – ' + add(hi);
  }

  window.FG = { settings: settings, deliveryRange: deliveryRange, itemMeta: itemMeta, isUpload: isUpload, user: user, cart: cart, wishlist: wishlist, money: money, esc: esc, sync: sync, pull: pull,
                toast: toast, busy: busy, requireLogin: requireLogin, page: page };

  var I = {
    home: '<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
    create: '<path d="M8 3L3 6l2 5 2-1v11h10V10l2 1 2-5-5-3c0 2-2 3-4 3S8 5 8 3z"/>',
    cart: '<path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2"/><circle cx="10" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/>',
    orders: '<path d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path d="M4 7l8 4 8-4M12 11v10"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>'
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + I[name] + '</svg>';
  }
  function countBadge(n) { return n ? '<span class="fg-count num" data-cart-count>' + (n > 99 ? '99+' : n) + '</span>' : ''; }

  function refreshCounts() {
    var w = wishlist().length;
    document.querySelectorAll('[data-wish-link]').forEach(function (a) {
      var b = a.querySelector('.fg-count');
      if (!w) { if (b) b.remove(); return; }
      if (!b) { b = document.createElement('span'); b.className = 'fg-count num'; a.appendChild(b); }
      b.textContent = w > 99 ? '99+' : w;
    });
    var n = count(cart());
    document.querySelectorAll('[data-cart-link]').forEach(function (a) {
      var b = a.querySelector('.fg-count');
      if (!n) { if (b) b.remove(); return; }
      if (!b) { b = document.createElement('span'); b.className = 'fg-count num'; a.appendChild(b); }
      b.textContent = n > 99 ? '99+' : n;
      a.setAttribute('aria-label', 'Cart, ' + n + ' item' + (n === 1 ? '' : 's'));
    });
  }

  function buildHeader(header) {
    var u = user(), n = count(cart());
    var nav = [['index.html', 'Shop', 'index'], ['design.html', 'Create', 'design'], ['orders.html', 'Orders', 'orders'],
               ['about.html', 'About', 'about'], ['contact.html', 'Contact', 'contact']].map(function (l) {
      return '<a href="' + l[0] + '"' + (l[2] === page ? ' aria-current="page"' : '') + '>' + l[1] + '</a>';
    }).join('');
    header.className = 'fg-header';
    header.innerHTML = '<div class="fg-header-inner">' +
      '<a class="fg-logo" href="index.html" aria-label="Fine Graphics home">Fine<span>Graphics</span></a>' +
      '<nav class="fg-nav" aria-label="Main">' + nav + '</nav>' +
      '<div class="fg-actions">' +
        '<a class="fg-icon-btn" href="wishlist.html" data-wish-link aria-label="Wishlist">' + icon('heart') + countBadge(wishlist().length) + '</a>' +
        '<a class="fg-icon-btn" href="cart.html" data-cart-link aria-label="Cart">' + icon('cart') + countBadge(n) + '</a>' +
        (u ? '<div class="fg-account fg-desktop-only"><button type="button" class="fg-avatar" aria-haspopup="true" aria-expanded="false" aria-label="Account">' +
               esc((u.fname || u.username || '?').charAt(0).toUpperCase()) + '</button>' +
             '<div class="fg-menu" hidden><p>' + esc(u.fname || u.username) + '</p><a href="profile.html">Account</a><a href="orders.html">Orders</a>' +
             '<a href="wishlist.html">Wishlist</a><button type="button" data-logout>Log out</button></div></div>'
           : '<a class="btn btn-sm fg-desktop-only" href="login.html">Log in</a>') +
        '<button type="button" class="fg-icon-btn fg-phone-only" id="fgMenuBtn" aria-label="Menu" aria-expanded="false" aria-controls="fgMenu">' + icon('menu') + '</button>' +
      '</div></div>';
    buildMenu(header, u);

    var avatar = header.querySelector('.fg-avatar'), menu = header.querySelector('.fg-menu');
    if (avatar) {
      avatar.addEventListener('click', function (e) {
        e.stopPropagation(); menu.hidden = !menu.hidden; avatar.setAttribute('aria-expanded', String(!menu.hidden));
      });
      document.addEventListener('click', function (e) { if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; avatar.setAttribute('aria-expanded', 'false'); } });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; avatar.focus(); } });
    }
  }

  // Phone menu: every page in one place, opened from the header.
  function buildMenu(header, u) {
    var links = [['index.html', 'Shop'], ['design.html', 'Create your own'], ['orders.html', 'Orders'], ['wishlist.html', 'Wishlist'],
                 ['cart.html', 'Cart'], ['about.html', 'About'], ['contact.html', 'Contact']];
    var sheet = document.createElement('div');
    sheet.className = 'fg-sheet'; sheet.id = 'fgMenu'; sheet.hidden = true;
    sheet.innerHTML = '<div class="fg-sheet-panel" role="dialog" aria-modal="true" aria-label="Menu">' +
      '<div class="fg-sheet-head">' + (u ? '<div class="fg-sheet-user"><span class="fg-avatar" aria-hidden="true">' + esc((u.fname || u.username || '?').charAt(0).toUpperCase()) +
        '</span><div><strong>' + esc(u.fname || u.username) + '</strong><a href="profile.html">Account</a></div></div>' : '<a class="fg-logo" href="index.html">Fine<span>Graphics</span></a>') +
      '<button type="button" class="fg-icon-btn" data-close aria-label="Close menu">' + icon('close') + '</button></div>' +
      '<nav class="fg-sheet-nav" aria-label="Menu">' + links.map(function (l) {
        return '<a href="' + l[0] + '"' + (l[0].replace('.html', '') === page ? ' aria-current="page"' : '') + '>' + l[1] + '</a>';
      }).join('') + '</nav>' +
      '<div class="fg-sheet-foot">' + (u ? '<button type="button" class="btn btn-light btn-block" data-logout>Log out</button>'
        : '<a class="btn btn-block" href="login.html">Log in</a><a class="btn btn-light btn-block" href="register.html">Create account</a>') + '</div></div>';
    document.body.appendChild(sheet);
    var btn = header.querySelector('#fgMenuBtn');
    function open() { sheet.hidden = false; btn.setAttribute('aria-expanded', 'true'); document.documentElement.classList.add('no-scroll'); sheet.querySelector('[data-close]').focus(); }
    function close() { sheet.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.documentElement.classList.remove('no-scroll'); btn.focus(); }
    btn.addEventListener('click', open);
    sheet.addEventListener('click', function (e) { if (e.target === sheet || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !sheet.hidden) close(); });
  }

  function buildTabbar() {
    var u = user(), n = count(cart());
    var tabs = [['index.html', 'Home', 'home', 'index'], ['design.html', 'Create', 'create', 'design'], ['cart.html', 'Cart', 'cart', 'cart'],
                ['orders.html', 'Orders', 'orders', 'orders'], [u ? 'profile.html' : 'login.html', u ? 'Account' : 'Log in', 'account', 'profile']];
    var bar = document.createElement('nav');
    bar.className = 'fg-tabbar';
    bar.setAttribute('aria-label', 'Quick links');
    bar.innerHTML = tabs.map(function (t) {
      var on = t[3] === page || (t[3] === 'profile' && /^(login|register|wishlist)$/.test(page));
      return '<a href="' + t[0] + '"' + (on ? ' aria-current="page"' : '') + (t[2] === 'cart' ? ' data-cart-link' : '') + '>' +
             icon(t[2]) + t[1] + (t[2] === 'cart' ? countBadge(n) : '') + '</a>';
    }).join('');
    document.body.appendChild(bar);
    document.body.classList.add('has-tabbar');
  }

  function buildFooter(footer) {
    footer.className = 'fg-footer';
    footer.innerHTML = '<div class="fg-footer-inner">' +
      '<div><a class="fg-logo" href="index.html">Fine<span>Graphics</span></a>' +
        '<p>Custom T‑shirts printed in Tirupur. Front and back prints, delivered across India. Pay cash on delivery.</p></div>' +
      '<div><h2>Shop</h2><nav aria-label="Shop"><a href="index.html#designs">All designs</a><a href="design.html">Create your own</a>' +
        '<a href="orders.html">Track an order</a><a href="wishlist.html">Wishlist</a></nav></div>' +
      '<div><h2>Help</h2><nav aria-label="Help"><a href="tel:+' + PHONE_RAW + '">' + PHONE + '</a>' +
        '<a href="https://wa.me/' + PHONE_RAW + '" target="_blank" rel="noopener">WhatsApp</a>' +
        '<a href="mailto:' + EMAIL + '">' + EMAIL + '</a><a href="contact.html">Contact &amp; address</a><a href="about.html">About us</a></nav></div>' +
      '</div><p class="fg-footer-copy">© ' + new Date().getFullYear() + ' Fine Graphics, Tirupur</p>';
  }

  function init() {
    document.body.classList.add('fg-page', 'fg-page-' + page);
    var header = document.querySelector('header[data-fg]');
    if (header) buildHeader(header);
    if (document.body.dataset.tabbar !== 'off') buildTabbar();
    var footer = document.querySelector('footer[data-fg]');
    if (footer) buildFooter(footer);
    document.addEventListener('click', function (e) {
      if (!e.target.closest('[data-logout]')) return;
      localStorage.removeItem('currentUser');   // site.js also ends the server session
      location.href = 'index.html';
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.addEventListener('storage', function (e) { if (e.key && /^(cart|wishlist)_/.test(e.key)) refreshCounts(); });
})();
