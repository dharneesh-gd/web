/*
 * Fine Graphics - shared browser helper (loaded first on every page).
 *
 * 1. When the server says a login has expired (HTTP 401), the stale
 *    copy in localStorage is cleared and the visitor is sent to the right
 *    login page, instead of the page silently failing.
 * 2. When a page logs out (removes currentUser / adminUser from
 *    localStorage), the server session is ended too.
 * 3. escapeHTML() is available to pages that build HTML from data.
 */
(function () {
  'use strict';

  // Some in-app browsers (inside social apps) block localStorage. Fall back to memory so the site still works.
  (function () {
    var ok = false;
    try { var k = '__fg'; window.localStorage.setItem(k, '1'); window.localStorage.removeItem(k); ok = true; } catch (e) { /* blocked */ }
    if (ok) return;
    var mem = {};
    var shim = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; },
      clear: function () { mem = {}; },
      key: function (i) { return Object.keys(mem)[i] || null; },
      get length() { return Object.keys(mem).length; }
    };
    try { Object.defineProperty(window, 'localStorage', { value: shim, configurable: true }); } catch (e) { /* nothing more we can do */ }
  })();

  // If a script fails to load (weak signal, server waking up), offer a reload instead of a dead page.
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (!t || t.tagName !== 'SCRIPT' || !/\/assets\//.test(t.src || '')) return;
    if (document.getElementById('fgReload')) return;
    var bar = document.createElement('div');
    bar.id = 'fgReload';
    bar.setAttribute('role', 'alert');
    bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:999;background:#1c1730;color:#fff;padding:12px 14px;border-radius:14px;display:flex;gap:12px;align-items:center;justify-content:space-between;font:600 14px/1.4 system-ui,sans-serif';
    bar.textContent = "Part of the page didn't load.";
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Reload';
    b.style.cssText = 'border:0;border-radius:999px;background:#ffd24a;color:#1c1730;font:700 14px system-ui,sans-serif;padding:8px 16px;white-space:nowrap';
    b.addEventListener('click', function () { location.reload(); });
    bar.appendChild(b);
    (document.body || document.documentElement).appendChild(bar);
  }, true);

  window.escapeHTML = function (value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  var onLoginPage = page === 'login.html' || page === 'login' || page === 'register.html' || page === 'register';
  var onAdminLogin = page === 'admin-login.html' || page === 'admin-login';

  // --- End the server session when a page logs out -------------------------
  var originalRemove = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function (key) {
    var hadValue = this === window.localStorage && this.getItem(key) !== null;
    originalRemove.apply(this, arguments);
    if (!hadValue) return;
    var scope = key === 'currentUser' ? 'user' : key === 'adminUser' ? 'admin' : null;
    if (!scope) return;
    var url = '/logout?scope=' + scope;
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(url)) return;
    } catch (e) { /* fall through */ }
    try { fetch(url, { method: 'POST', credentials: 'same-origin', keepalive: true }); } catch (e) { /* ignore */ }
  };

  // --- Handle expired logins -------------------------------------------------
  var originalFetch = window.fetch.bind(window);
  var redirecting = false;
  window.fetch = function (input, init) {
    init = init || {};
    if (!init.credentials) init.credentials = 'same-origin';
    return originalFetch(input, init).then(function (response) {
      if (response.status === 401 && !redirecting) {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var isAdminCall = /\/admin\//.test(url) && !/\/admin\/login/.test(url);
        var isLoginCall = /\/(admin\/)?login$/.test(url.split('?')[0]);
        if (!isLoginCall) {
          if (isAdminCall && !onAdminLogin) {
            redirecting = true;
            originalRemove.call(localStorage, 'adminUser');
            alert('Your admin session has ended. Please log in again.');
            location.href = 'admin-login.html';
          } else if (!isAdminCall && !onLoginPage && localStorage.getItem('currentUser')) {
            redirecting = true;
            originalRemove.call(localStorage, 'currentUser');
            alert('Your session has ended. Please log in again.');
            location.href = 'login.html';
          }
        }
      }
      return response;
    });
  };

  // If the browser still remembers a user but the server session is gone
  // (for example after 7 days), clear it early so pages don't look logged in.
  if (!onLoginPage && !onAdminLogin && localStorage.getItem('currentUser')) {
    originalFetch('/me', { credentials: 'same-origin' }).then(function (r) {
      if (r.status === 401) originalRemove.call(localStorage, 'currentUser');
    }).catch(function () { /* offline: leave as is */ });
  }
})();

/* Fetch JSON and try again a few times: the free server can take a moment to wake up. */
window.fgFetchJSON = async function (url, tries) {
  var last;
  for (var i = 0; i < (tries || 4); i++) {
    try {
      var res = await fetch(url, { cache: 'no-cache' });
      if (res.status === 404) return { success: false, notFound: true };
      if (res.ok) return await res.json();
      last = new Error('Server busy');
    } catch (e) { last = e; }
    await new Promise(function (r) { setTimeout(r, 1200 * (i + 1)); });
  }
  throw last || new Error('Network error');
};
