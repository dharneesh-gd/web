/* Fine Graphics - cart */
(function () {
  'use strict';
  var GST = 0.18;
  var $ = function (id) { return document.getElementById(id); };
  var user = FG.requireLogin();
  if (!user) return;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  var saving = false;
  async function save(cart, msg) {
    if (saving) return;
    saving = true;
    try { await FG.sync(cart, null); if (msg) FG.toast(msg); }
    catch (e) { FG.toast(e.message); }
    finally { saving = false; render(); }
  }

  function render() {
    var cart = FG.cart(), box = $('lines');
    box.textContent = '';
    $('emptyState').hidden = cart.length > 0;
    $('cartBody').hidden = cart.length === 0;
    var count = cart.reduce(function (n, i) { return n + (Number(i.quantity) || 1); }, 0);
    $('cartCount').textContent = count ? count + (count === 1 ? ' item' : ' items') : '';
    var sub = 0;
    cart.forEach(function (it, idx) {
      var qty = Number(it.quantity) || 1, line = (Number(it.price) || 0) * qty;
      sub += line;
      var row = el('div', 'line');
      var shirts = el('div', 'line-shirts');
      if (window.FGShirt) FGShirt.minis(shirts, it, it.image, it.second_image, window.innerWidth < 380 ? 66 : window.innerWidth < 430 ? 78 : 92);
      var main = el('div', 'line-main');
      var top = el('div', 'line-top');
      var name = el('div', 'line-name');
      name.appendChild(el('span', null, it.name || 'T-shirt'));
      if (FG.isUpload(it)) name.appendChild(el('span', 'badge', 'Your upload'));
      top.appendChild(name);
      var rm = el('button', 'link-danger', 'Remove'); rm.type = 'button';
      rm.setAttribute('aria-label', 'Remove ' + (it.name || 'item'));
      rm.addEventListener('click', function () { var c = FG.cart(); c.splice(idx, 1); save(c, 'Removed'); });
      top.appendChild(rm);
      main.appendChild(top);
      FG.itemMeta(it).forEach(function (t) { main.appendChild(el('span', 'line-meta', t)); });
      var actions = el('div', 'line-actions');
      var step = el('div', 'stepper');
      var minus = el('button', null, '−'); minus.type = 'button'; minus.setAttribute('aria-label', 'One less'); minus.disabled = qty <= 1;
      var out = el('output', 'num', qty);
      var plus = el('button', null, '+'); plus.type = 'button'; plus.setAttribute('aria-label', 'One more'); plus.disabled = qty >= 50;
      minus.addEventListener('click', function () { var c = FG.cart(); c[idx].quantity = qty - 1; save(c); });
      plus.addEventListener('click', function () { var c = FG.cart(); c[idx].quantity = qty + 1; save(c); });
      step.appendChild(minus); step.appendChild(out); step.appendChild(plus);
      actions.appendChild(step);
      actions.appendChild(el('span', 'line-price num', FG.money(line * (1 + GST))));
      main.appendChild(actions);
      row.appendChild(shirts); row.appendChild(main);
      box.appendChild(row);
    });
    var tax = Math.round(sub * GST * 100) / 100;
    $('sumSub').textContent = FG.money(sub);
    $('sumTax').textContent = FG.money(tax);
    $('sumTotal').textContent = FG.money(sub + tax);
    $('barTotal').textContent = FG.money(sub + tax);
  }

  document.addEventListener('fg:data', render);
  render();
  FG.pull();
})();
