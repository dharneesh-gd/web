/*
 * Fine Graphics - one header, phone menu and footer for every customer page.
 * Pages keep their own scripts; this file only draws the shared frame.
 */
(function () {
  'use strict';

  var PHONE = '+91 98437 65564', PHONE_RAW = '919843765564', EMAIL = 'finegps@gmail.com';
  var page = (location.pathname.split('/').pop() || 'index.html').replace('.html', '') || 'index';

  function user() {
    try { return JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (e) { return null; }
  }
  function cartCount(u) {
    if (!u) return 0;
    try {
      return JSON.parse(localStorage.getItem('cart_' + u.username) || '[]')
        .reduce(function (n, i) { return n + (Number(i.quantity) || 1); }, 0);
    } catch (e) { return 0; }
  }
  function esc(v) { return window.escapeHTML ? escapeHTML(v) : String(v == null ? '' : v); }

  var LINKS = [
    { href: 'index.html#designs', label: 'Shop', key: 'index' },
    { href: 'design.html?custom=1', label: 'Print your design', key: 'design' },
    { href: 'orders.html', label: 'My Orders', key: 'orders' },
    { href: 'about.html', label: 'About', key: 'about' },
    { href: 'contact.html', label: 'Contact', key: 'contact' }
  ];

  var ICONS = {
    cart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10" cy="20" r="1.5" fill="currentColor"/><circle cx="17" cy="20" r="1.5" fill="currentColor"/></svg>',
    menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
  };

  function buildHeader(header) {
    var u = user(), count = cartCount(u);
    var initial = u ? esc((u.fname || u.username || '?').charAt(0).toUpperCase()) : '';
    var navLinks = LINKS.map(function (l) {
      var current = l.key === page && !(page === 'design' && location.search.indexOf('custom=1') < 0);
      return '<a href="' + l.href + '"' + (current ? ' aria-current="page"' : '') + '>' + l.label + '</a>';
    }).join('');

    header.className = 'fg-header';
    header.innerHTML =
      '<div class="fg-header-inner">' +
        '<button type="button" class="fg-icon-btn fg-menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="fgDrawer">' + ICONS.menu + '</button>' +
        '<a class="fg-logo" href="index.html">Fine<span>Graphics</span></a>' +
        '<nav class="fg-nav" aria-label="Main">' + navLinks + '</nav>' +
        '<div class="fg-actions">' +
          '<a class="fg-icon-btn fg-cart" href="cart.html" aria-label="Cart, ' + count + ' item' + (count === 1 ? '' : 's') + '">' + ICONS.cart +
            (count ? '<span class="fg-badge">' + (count > 99 ? '99+' : count) + '</span>' : '') + '</a>' +
          (u
            ? '<div class="fg-account"><button type="button" class="fg-avatar" aria-haspopup="true" aria-expanded="false" aria-label="Account menu">' + initial + '</button>' +
              '<div class="fg-account-menu" hidden><p class="fg-account-name">' + esc(u.fname || u.username) + '</p>' +
              '<a href="profile.html">Profile &amp; address</a><a href="orders.html">My orders</a><a href="wishlist.html">Wishlist</a>' +
              '<button type="button" class="fg-logout">Log out</button></div></div>'
            : '<a class="fg-login" href="login.html">Log in</a>') +
        '</div>' +
      '</div>' +
      // Hidden spots that the older page scripts still write into
      '<div hidden><div id="authButtons"></div><span id="cartCount"></span><span id="wishlistCount"></span></div>';

    var drawer = document.createElement('div');
    drawer.className = 'fg-drawer';
    drawer.id = 'fgDrawer';
    drawer.hidden = true;
    drawer.innerHTML =
      '<div class="fg-drawer-panel" role="dialog" aria-modal="true" aria-label="Menu">' +
        '<div class="fg-drawer-top"><a class="fg-logo" href="index.html">Fine<span>Graphics</span></a>' +
        '<button type="button" class="fg-icon-btn fg-drawer-close" aria-label="Close menu">' + ICONS.close + '</button></div>' +
        (u ? '<p class="fg-drawer-hello">Hi, ' + esc(u.fname || u.username) + '</p>' : '') +
        '<nav class="fg-drawer-nav" aria-label="Menu">' + navLinks +
          '<a href="cart.html">Cart' + (count ? ' (' + count + ')' : '') + '</a>' +
          (u ? '<a href="wishlist.html">Wishlist</a><a href="profile.html">Profile &amp; address</a>' : '') +
        '</nav>' +
        '<div class="fg-drawer-bottom">' +
          (u ? '<button type="button" class="fg-btn fg-btn-ghost fg-logout">Log out</button>'
             : '<a class="fg-btn" href="login.html">Log in</a><a class="fg-btn fg-btn-ghost" href="register.html">Create account</a>') +
          '<p class="fg-drawer-note">💵 Cash on delivery · Printed in Tirupur</p>' +
        '</div>' +
      '</div>';
    document.body.appendChild(drawer);

    var menuBtn = header.querySelector('.fg-menu-btn');
    function openDrawer() {
      drawer.hidden = false;
      requestAnimationFrame(function () { drawer.classList.add('open'); });
      menuBtn.setAttribute('aria-expanded', 'true');
      document.documentElement.classList.add('fg-no-scroll');
      drawer.querySelector('.fg-drawer-close').focus();
    }
    function closeDrawer() {
      drawer.classList.remove('open');
      menuBtn.setAttribute('aria-expanded', 'false');
      document.documentElement.classList.remove('fg-no-scroll');
      setTimeout(function () { drawer.hidden = true; }, 220);
      menuBtn.focus();
    }
    menuBtn.addEventListener('click', openDrawer);
    drawer.querySelector('.fg-drawer-close').addEventListener('click', closeDrawer);
    drawer.addEventListener('click', function (e) { if (e.target === drawer) closeDrawer(); });
    drawer.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', closeDrawer); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !drawer.hidden) closeDrawer(); });

    var avatar = header.querySelector('.fg-avatar'), menu = header.querySelector('.fg-account-menu');
    if (avatar) {
      avatar.addEventListener('click', function (e) {
        e.stopPropagation();
        menu.hidden = !menu.hidden;
        avatar.setAttribute('aria-expanded', String(!menu.hidden));
      });
      document.addEventListener('click', function (e) {
        if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; avatar.setAttribute('aria-expanded', 'false'); }
      });
    }
    document.querySelectorAll('.fg-logout').forEach(function (b) {
      b.addEventListener('click', function () {
        localStorage.removeItem('currentUser');   // site.js also ends the server session
        location.href = 'index.html';
      });
    });
  }

  function buildFooter(footer) {
    footer.className = 'fg-footer';
    footer.innerHTML =
      '<div class="fg-footer-inner">' +
        '<div class="fg-footer-brand"><a class="fg-logo" href="index.html">Fine<span>Graphics</span></a>' +
          '<p>Custom printed T-shirts from Tirupur. Your design, your colour, your size.</p>' +
          '<p class="fg-footer-cod">💵 Cash on delivery across India</p></div>' +
        '<div><h2>Shop</h2><a href="index.html#designs">All designs</a><a href="design.html?custom=1">Print your own design</a>' +
          '<a href="orders.html">Track my order</a><a href="cart.html">Cart</a></div>' +
        '<div><h2>Help</h2><a href="tel:+' + PHONE_RAW + '">📞 ' + PHONE + '</a>' +
          '<a href="https://wa.me/' + PHONE_RAW + '" target="_blank" rel="noopener">💬 WhatsApp us</a>' +
          '<a href="mailto:' + EMAIL + '">✉️ ' + EMAIL + '</a><a href="contact.html">Visit us in Tirupur</a></div>' +
      '</div>' +
      '<p class="fg-footer-copy">© ' + new Date().getFullYear() + ' Fine Graphics, Tirupur. All rights reserved.</p>';
  }

  function init() {
    document.body.classList.add('fg-page', 'fg-page-' + page);
    var header = document.querySelector('header[data-fg]') || document.querySelector('body > header');
    if (!header) { header = document.createElement('header'); document.body.insertBefore(header, document.body.firstChild); }
    buildHeader(header);
    var footer = document.querySelector('footer');
    if (!footer) { footer = document.createElement('footer'); document.body.appendChild(footer); }
    buildFooter(footer);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Keep the cart badge right when a page changes the cart
  window.addEventListener('storage', function (e) {
    if (e.key && e.key.indexOf('cart_') === 0) {
      var u = user(), badge = document.querySelector('.fg-cart');
      if (badge) {
        var n = cartCount(u);
        var b = badge.querySelector('.fg-badge');
        if (!b && n) { b = document.createElement('span'); b.className = 'fg-badge'; badge.appendChild(b); }
        if (b) { if (n) b.textContent = n > 99 ? '99+' : n; else b.remove(); }
      }
    }
  });
})();
