/* Fine Graphics - contact form: opens WhatsApp with the message ready to send */
(function () {
  'use strict';
  var form = document.getElementById('contactForm');
  if (!form) return;
  var u = window.FG && FG.user();
  if (u) form.elements.name.value = [u.fname, u.lname].filter(Boolean).join(' ');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!form.reportValidity()) return;
    var text = 'Hi Fine Graphics, I am ' + form.elements.name.value.trim() + '.\n\n' + form.elements.message.value.trim();
    window.open('https://wa.me/919843765564?text=' + encodeURIComponent(text), '_blank', 'noopener');
  });
})();
