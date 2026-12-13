/* Fine Graphics - checkout: address, cash on delivery, place order */
(function () {
  'use strict';
  var GST = 0.18;
  var $ = function (id) { return document.getElementById(id); };
  var user = FG.requireLogin();
  if (!user) return;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  // Fill the form from the saved profile (fresh copy from the server when possible)
  function fill(u) {
    if (!$('fullName').value) $('fullName').value = [u.fname, u.lname].filter(Boolean).join(' ');
    if (!$('phone').value) $('phone').value = u.mobile || '';
    if (!$('email').value) $('email').value = u.email || '';
    if (!$('address').value) $('address').value = u.address || '';
    if (!$('district').value) $('district').value = u.district || '';
  }
  fill(user);
  fetch('/me').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    if (d && d.success && d.user) { localStorage.setItem('currentUser', JSON.stringify(d.user)); fill(d.user); }
  }).catch(function () {});

  function render() {
    var cart = FG.cart();
    if (!cart.length) { location.replace('cart.html'); return; }
    var box = $('items'), sub = 0;
    box.textContent = '';
    cart.forEach(function (it) {
      var qty = Number(it.quantity) || 1, line = (Number(it.price) || 0) * qty;
      sub += line;
      var row = el('div', 'mini-line');
      var shirts = el('div', 'line-shirts');
      if (window.FGShirt) FGShirt.minis(shirts, it, it.image, it.second_image, 64);
      var info = el('div');
      info.appendChild(el('strong', null, it.name || 'T-shirt'));
      info.appendChild(el('span', 'line-meta', fgMeta(it) + (qty > 1 ? ' · ×' + qty : '')));
      row.appendChild(shirts); row.appendChild(info);
      row.appendChild(el('span', 'line-price num', FG.money(line * (1 + GST))));
      box.appendChild(row);
    });
    var tax = Math.round(sub * GST * 100) / 100;
    $('sumSub').textContent = FG.money(sub);
    $('sumTax').textContent = FG.money(tax);
    $('sumTotal').textContent = FG.money(sub + tax);
    $('barTotal').textContent = FG.money(sub + tax);
  }
  function fgMeta(it) {
    var c = String(it.tshirt_color || ''); c = c.charAt(0).toUpperCase() + c.slice(1);
    return [c, it.tshirt_size].filter(Boolean).join(' · ') + (it.second_design_name ? ' · Front + back' : '');
  }

  function showError(msg) { var n = $('formMsg'); n.textContent = msg; n.hidden = false; n.scrollIntoView({ block: 'center', behavior: 'smooth' }); }

  $('checkoutForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    $('formMsg').hidden = true;
    if (!this.reportValidity()) return;
    var btn = (e.submitter && e.submitter.id) ? e.submitter : $('placeBtn');
    var cart = FG.cart();
    var shipping = { fullName: $('fullName').value.trim(), phone: $('phone').value.trim(), email: $('email').value.trim(),
                     address: $('address').value.trim(), district: $('district').value.trim(), country: 'India' };
    FG.busy(btn, true, 'Placing order');
    try {
      var res = await fetch('/saveOrder', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: user.username, items: cart, shipping: shipping, payment_method: 'Cash on Delivery' }) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.success) throw new Error(data.message || 'Could not place the order. Please try again.');
      // Keep the address for next time, then empty the cart.
      if ($('saveAddress').checked) {
        fetch('/updateProfile', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: user.username, address: shipping.address, mobile: shipping.phone, district: shipping.district }) })
          .then(function (r) { return r.json(); }).then(function (d) { if (d && d.username) localStorage.setItem('currentUser', JSON.stringify(d)); }).catch(function () {});
      }
      try { await FG.sync([], null); } catch (err) { localStorage.setItem('cart_' + user.username, '[]'); }
      location.href = 'orders.html?placed=' + encodeURIComponent(data.order_id);
    } catch (err) {
      FG.busy(btn, false);
      showError(err.message);
    }
  });

  FG.settings().then(function (st) { $('etaDates').textContent = FG.deliveryRange(new Date(), st); $('eta').hidden = false; });
  // Prices follow the shop's current rate: refresh the cart from the server first.
  render();
  FG.pull().then(render);
})();
