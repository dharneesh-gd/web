/* Fine Graphics - My Orders: delivery timeline, shirt previews, reviews and uploaded designs */
(function () {
  'use strict';

  // ---------- shirt previews ----------
  var shirts = [];
  window.registerShirt = function (item, imageSrc) {
    shirts.push({ item: item, src: imageSrc });
    return shirts.length - 1;
  };
  window.hydrateShirts = function () {
    document.querySelectorAll('.shirt-slot').forEach(function (slot) {
      if (slot.dataset.done) return;
      var entry = shirts[Number(slot.dataset.idx)];
      if (!entry || !window.FGShirt) return;
      slot.dataset.done = '1';
      FGShirt.minis(slot, entry.item, entry.src, entry.item.second_image, 96);
    });
  };

  // ---------- delivery timeline ----------
  var STEPS = [
    { key: 'Ordered', label: 'Ordered' },
    { key: 'Processing', label: 'Printing' },
    { key: 'Shipped', label: 'Shipped' },
    { key: 'Completed', label: 'Delivered' }
  ];
  var STEP_INDEX = { Ordered: 0, Pending: 0, Processing: 1, Shipped: 2, Completed: 3 };

  window.renderTracking = function (order) {
    if (order.status === 'Cancelled') {
      return '<div class="track cancelled"><strong>Cancelled.</strong> This order will not be delivered. ' +
             'Call or WhatsApp us if this is a mistake.</div>';
    }
    var at = STEP_INDEX[order.status] != null ? STEP_INDEX[order.status] : 0;
    var html = '<ol class="track" aria-label="Delivery progress">';
    STEPS.forEach(function (s, i) {
      var state = i < at ? 'done' : i === at ? 'current' : 'todo';
      html += '<li class="' + state + '"><span class="dot" aria-hidden="true">' + (i < at || (i === at && i === 3) ? '✓' : i + 1) +
              '</span><span class="lbl">' + s.label + (state === 'current' && i < 3 ? ' <em>(now)</em>' : '') + '</span></li>';
    });
    html += '</ol>';
    if (order.courier || order.tracking_number) {
      html += '<p class="track-info">🚚 ' + escapeHTML(order.courier || 'Courier') +
              (order.tracking_number ? ' · Tracking no. <strong class="code">' + escapeHTML(order.tracking_number) + '</strong>' : '') + '</p>';
    }
    if (order.status !== 'Completed') {
      html += '<p class="track-info">💵 Pay ₹' + Number(order.total || 0).toFixed(2) + ' in cash when it arrives.</p>';
    }
    return html;
  };

  // ---------- reviews ----------
  var myReviews = {};
  window.loadMyReviews = async function () {
    try {
      var r = await (await fetch('/myReviews')).json();
      if (r.success) myReviews = r.reviews || {};
    } catch (e) { /* not essential */ }
  };
  window.reviewButton = function (designName) {
    var done = myReviews[designName];
    var label = done ? '★ You rated ' + done + '/5 · Edit' : '⭐ Rate it & add a photo';
    return '<button type="button" class="review-btn" data-design="' + escapeHTML(designName) + '">' + label + '</button>';
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.review-btn');
    if (b) openReviewForm(b.dataset.design);
  });

  function readPhoto(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Please choose a JPG, PNG or WEBP photo.'));
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var scale = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = function () { reject(new Error("That file doesn't look like a photo.")); };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openReviewForm(designName) {
    var rating = myReviews[designName] || 0, photo = '';
    var wrap = document.createElement('div');
    wrap.className = 'rv-overlay';
    wrap.innerHTML =
      '<form class="rv-card" novalidate>' +
        '<h3>Rate "' + escapeHTML(designName) + '"</h3>' +
        '<div class="rv-stars" role="radiogroup" aria-label="Your rating">' +
          [1, 2, 3, 4, 5].map(function (n) {
            return '<button type="button" role="radio" data-n="' + n + '" aria-label="' + n + ' star' + (n > 1 ? 's' : '') + '">★</button>';
          }).join('') +
        '</div>' +
        '<textarea maxlength="600" placeholder="How did the print and fabric turn out? (optional)"></textarea>' +
        '<label class="rv-photo">📷 Add a photo of your T-shirt (optional)<input type="file" accept="image/png,image/jpeg,image/webp"></label>' +
        '<img class="rv-preview" alt="" hidden>' +
        '<p class="rv-msg" role="status"></p>' +
        '<div class="rv-actions"><button type="button" class="rv-cancel">Cancel</button><button type="submit" class="rv-send">Post review</button></div>' +
      '</form>';
    document.body.appendChild(wrap);
    var form = wrap.querySelector('form'), msg = wrap.querySelector('.rv-msg');
    function paint() {
      wrap.querySelectorAll('.rv-stars button').forEach(function (b) {
        var on = Number(b.dataset.n) <= rating;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', Number(b.dataset.n) === rating);
      });
    }
    paint();
    wrap.querySelectorAll('.rv-stars button').forEach(function (b) {
      b.addEventListener('click', function () { rating = Number(b.dataset.n); paint(); });
    });
    wrap.querySelector('input[type=file]').addEventListener('change', async function () {
      if (!this.files[0]) return;
      try {
        photo = await readPhoto(this.files[0]);
        var pv = wrap.querySelector('.rv-preview');
        pv.src = photo; pv.hidden = false;
      } catch (err) { msg.textContent = err.message; }
    });
    function close() { wrap.remove(); }
    wrap.querySelector('.rv-cancel').addEventListener('click', close);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!rating) { msg.textContent = 'Please tap the stars to choose a rating.'; return; }
      var send = wrap.querySelector('.rv-send');
      send.disabled = true; send.textContent = 'Posting...';
      try {
        var res = await (await fetch('/addReview', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ design_name: designName, rating: rating, comment: form.querySelector('textarea').value, photo: photo })
        })).json();
        if (!res.success) throw new Error(res.message);
        myReviews[designName] = rating;
        document.querySelectorAll('.review-btn').forEach(function (b) {
          if (b.dataset.design === designName) b.textContent = '★ You rated ' + rating + '/5 · Edit';
        });
        close();
      } catch (err) {
        msg.textContent = err.message || 'Could not post your review. Please try again.';
        send.disabled = false; send.textContent = 'Post review';
      }
    });
    wrap.querySelector('.rv-stars button').focus();
  }

  // ---------- uploaded (custom) designs ----------
  var CUSTOM_STEPS = ['Received', 'Approved', 'Printing', 'Shipped', 'Delivered'];
  window.loadCustomRequests = async function () {
    var user;
    try { user = JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (e) { user = null; }
    if (!user) return;
    try {
      var res = await (await fetch('/getCustomRequests/' + encodeURIComponent(user.username))).json();
      if (!res.success || !res.requests.length) return;
      var list = document.getElementById('customRequestsList');
      document.getElementById('customRequestsBlock').hidden = false;
      list.innerHTML = '';
      res.requests.forEach(function (r) {
        var card = document.createElement('div');
        card.className = 'order-card custom-card';
        var at = CUSTOM_STEPS.indexOf(r.status);
        var track = r.status === 'Rejected'
          ? '<div class="track cancelled"><strong>Not accepted.</strong> ' + (r.admin_note ? escapeHTML(r.admin_note) : 'Please contact us for details.') + '</div>'
          : '<ol class="track">' + CUSTOM_STEPS.map(function (s, i) {
              var st = i < at ? 'done' : i === at ? 'current' : 'todo';
              return '<li class="' + st + '"><span class="dot" aria-hidden="true">' + (i < at || (i === at && i === 4) ? '✓' : i + 1) +
                     '</span><span class="lbl">' + s + '</span></li>';
            }).join('') + '</ol>';
        var price = r.quoted_price != null
          ? 'Final price: <strong>₹' + Number(r.quoted_price).toFixed(2) + '</strong> (cash on delivery)'
          : "Estimate ₹" + Number(r.estimated_price).toFixed(0) + ". We'll call you to confirm the final price.";
        card.innerHTML =
          '<div class="order-header"><div class="order-info"><h4>Request <span class="code">' + escapeHTML(r.request_id) + '</span></h4>' +
          '<p class="order-date">' + escapeHTML(r.created_at) + '</p></div>' +
          '<div class="order-status">' + escapeHTML(r.status) + '</div></div>' + track +
          '<div class="order-item"><div class="order-item-image custom-slot"></div><div class="order-item-details">' +
          '<p>' + Number(r.quantity) + ' × ' + escapeHTML(r.tshirt_color) + ' ' + escapeHTML(r.tshirt_size) + ' ' +
          escapeHTML(r.tshirt_type) + ' · ' + Number(r.design_width) + '×' + Number(r.design_height) + ' cm on the ' + escapeHTML(r.design_side) +
          (r.second_design_name ? ' + ' + Number(r.second_design_width) + '×' + Number(r.second_design_height) + ' cm on the other side' : '') + '</p>' +
          '<p>' + price + '</p>' + (r.admin_note && r.status !== 'Rejected' ? '<p>💬 ' + escapeHTML(r.admin_note) + '</p>' : '') +
          '</div></div>';
        list.appendChild(card);
        if (window.FGShirt) FGShirt.minis(card.querySelector('.custom-slot'), r, r.image, r.second_image, 96);
      });
    } catch (e) { /* section stays hidden */ }
  };
})();
