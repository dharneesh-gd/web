/* Fine Graphics - admin login */
(function () {
  'use strict';
  var form = document.getElementById('adminForm'), msg = document.getElementById('msg'), btn = document.getElementById('submitBtn');
  try { if (JSON.parse(localStorage.getItem('adminUser') || '{}').username) location.replace('admin.html'); } catch (e) {}
  document.querySelector('.pw-toggle').addEventListener('click', function () {
    var i = document.getElementById('password'), show = i.type === 'password';
    i.type = show ? 'text' : 'password'; this.textContent = show ? 'Hide' : 'Show'; this.setAttribute('aria-pressed', String(show));
  });
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    msg.hidden = true;
    if (!form.reportValidity()) return;
    btn.disabled = true; btn.textContent = 'Logging in…';
    try {
      var res = await fetch('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: document.getElementById('username').value.trim(), password: document.getElementById('password').value }) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.success) throw new Error(data.message || 'Wrong username or password.');
      localStorage.setItem('adminUser', JSON.stringify(data.user));
      location.replace('admin.html');
    } catch (err) {
      msg.textContent = err.message; msg.hidden = false;
      btn.disabled = false; btn.textContent = 'Log in';
    }
  });
})();
