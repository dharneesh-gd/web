/* Fine Graphics - account: details, saved address, links */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var user = FG.requireLogin();
  if (!user) return;

  function show(u) {
    $('avatar').textContent = (u.fname || u.username || '?').charAt(0).toUpperCase();
    $('who').textContent = [u.fname, u.lname].filter(Boolean).join(' ') || u.username;
    $('whoMeta').textContent = '@' + u.username + (u.email ? ' · ' + u.email : '');
    $('mobile').value = u.mobile || '';
    $('address').value = u.address || '';
    $('district').value = u.district || '';
  }
  show(user);
  fetch('/me').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    if (d && d.success && d.user) { localStorage.setItem('currentUser', JSON.stringify(d.user)); user = d.user; show(d.user); }
  }).catch(function () {});

  $('addressForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!this.reportValidity()) return;
    var btn = $('saveBtn');
    FG.busy(btn, true, 'Saving');
    try {
      var res = await fetch('/updateProfile', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: user.username, mobile: $('mobile').value.trim(), address: $('address').value.trim(), district: $('district').value.trim() }) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.username) throw new Error(data.message || 'Could not save.');
      localStorage.setItem('currentUser', JSON.stringify(data));
      FG.toast('Address saved');
    } catch (err) { FG.toast(err.message); }
    finally { FG.busy(btn, false); }
  });
})();
