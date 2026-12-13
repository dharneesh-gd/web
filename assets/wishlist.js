/* Fine Graphics - saved designs */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var user = FG.requireLogin();
  if (!user) return;
  var ids = {};
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function render() {
    var list = FG.wishlist(), grid = $('grid');
    grid.textContent = '';
    $('empty').hidden = list.length > 0;
    list.forEach(function (w) {
      var c = el('article', 'dcard');
      var box = el('div', 'dcard-img');
      if (w.image) { var img = el('img'); img.src = w.image; img.alt = ''; img.loading = 'lazy'; box.appendChild(img); }
      var body = el('div', 'dcard-body');
      var a = el('a', 'dcard-name', w.name);
      a.href = ids[w.name] ? 'design.html?design=' + ids[w.name] : 'index.html#designs';
      body.appendChild(a);
      body.appendChild(el('div', 'dcard-meta', ids[w.name] ? 'Tap to customise' : ''));
      var heart = el('button', 'heart'); heart.type = 'button'; heart.setAttribute('aria-pressed', 'true');
      heart.setAttribute('aria-label', 'Remove ' + w.name);
      heart.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
      heart.addEventListener('click', async function () {
        try { await FG.sync(null, FG.wishlist().filter(function (x) { return x.name !== w.name; })); FG.toast('Removed'); render(); }
        catch (e) { FG.toast(e.message); }
      });
      c.appendChild(box); c.appendChild(body); c.appendChild(heart);
      grid.appendChild(c);
    });
  }
  // Link each saved design to its designer page
  (window.fgFetchJSON ? fgFetchJSON('/getDesigns') : fetch('/getDesigns').then(function (r) { return r.json(); }))
    .then(function (res) { (res.designs || []).forEach(function (d) { ids[d.name] = d.id; }); render(); }).catch(function () {});
  document.addEventListener('fg:data', render);
  render();
  FG.pull();
})();
