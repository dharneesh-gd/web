/* Fine Graphics - log in and create account */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  // Only same-site pages are allowed as "next", never another website.
  var next = params.get('next') || '';
  if (!/^[a-z0-9-]+\.html([?#][^\s<>"']*)?$/i.test(next) || /^(login|register)\.html/i.test(next)) next = 'index.html';

  document.querySelectorAll('[data-keep-next]').forEach(function (a) {
    if (next !== 'index.html') a.href += '?next=' + encodeURIComponent(next);
  });
  document.querySelectorAll('.pw-toggle').forEach(function (b) {
    b.addEventListener('click', function () {
      var input = b.parentNode.querySelector('input');
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.textContent = show ? 'Hide' : 'Show';
      b.setAttribute('aria-pressed', String(show));
    });
  });
  function error(msg) { var n = $('msg'); n.textContent = msg; n.className = 'notice bad'; n.hidden = false; }

  async function post(url, body) {
    var res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok || !data.success) throw new Error(data.message || data.error || 'Something went wrong. Please try again.');
    return data;
  }
  async function logIn(username, password) {
    var data = await post('/login', { username: username, password: password });
    localStorage.setItem('currentUser', JSON.stringify(data.user));
    await FG.pull();
    location.replace(next);
  }

  var login = $('loginForm');
  if (login) {
    if (FG.user()) location.replace(next);
    if (params.get('registered') === '1') {
      var n = $('msg');
      n.textContent = 'Account created. Log in to continue.';
      n.className = 'notice ok'; n.hidden = false;
      var u = params.get('u') || '';
      if (/^[A-Za-z0-9_.-]{3,30}$/.test(u)) $('username').value = u;
      $('password').focus();
    }
    login.addEventListener('submit', async function (e) {
      e.preventDefault();
      $('msg').hidden = true;
      $('msg').className = 'notice bad';
      if (!login.reportValidity()) return;
      var btn = $('submitBtn');
      FG.busy(btn, true, 'Logging in');
      try { await logIn($('username').value.trim(), $('password').value); }
      catch (err) { FG.busy(btn, false); error(err.message); }
    });
  }

  var reg = $('registerForm');
  if (reg) {
    reg.addEventListener('submit', async function (e) {
      e.preventDefault();
      $('msg').hidden = true;
      if (!reg.reportValidity()) return;
      var btn = $('submitBtn');
      FG.busy(btn, true, 'Creating account');
      var u = $('username').value.trim(), pw = $('password').value;
      try {
        await post('/register', { fname: $('fname').value.trim(), lname: $('lname').value.trim(), email: $('email').value.trim(), username: u, password: pw });
        location.replace('login.html?registered=1&u=' + encodeURIComponent(u) + (next !== 'index.html' ? '&next=' + encodeURIComponent(next) : ''));
      } catch (err) { FG.busy(btn, false); error(err.message); }
    });
  }
})();
