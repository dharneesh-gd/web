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
