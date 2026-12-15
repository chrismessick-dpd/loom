/* people.html: the theme the suite keeps, set before the panel draws (the CSP forbids inline scripts). */
(function () {
  try {
    var t = (JSON.parse(localStorage.getItem('signoff.v1.settings') || '{}') || {}).theme;
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* storage blocked */ }
  document.addEventListener('DOMContentLoaded', function () {
    window.LoomPeople.mount(document.getElementById('pp-root'), {});
  });
})();
