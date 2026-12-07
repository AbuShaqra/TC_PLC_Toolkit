// The three-bar menu on narrow screens: toggles nav.open; a tap on a link or outside the bar closes it.
(function () {
    var nav = document.querySelector('nav'), btn = nav && nav.querySelector('.menu-btn');
    if (!btn) return;
    function set(open) { nav.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); }
    btn.addEventListener('click', function (e) { e.stopPropagation(); set(!nav.classList.contains('open')); });
    document.addEventListener('click', function (e) { if (!nav.contains(e.target) || e.target.closest('.links a')) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') set(false); });
})();
