/* The Ludarium's game interest counter, explained at /privacy/. No cookies or
   storage, and nothing sent with Global Privacy Control or Do Not Track on. */
(function (w, d, n) {
  // Google Analytics also gets affiliate, download, store, gift-hub and Cube Design Studio
  // (cds_checkout_click, cds_cta_click; Stripe links count as checkout) clicks as events. Store clicks are
  // Lemon Squeezy links, plus links to our own store pages marked data-ott-event="store_click".
  // gtag only exists on the live site and follows the visitor's cookie choice
  // (src/components/ConsentBanner.astro), so this sits apart from the counter below.
  var ga = function (ev) {
    var a = typeof w.gtag == 'function' && ev.target.closest && ev.target.closest('a[href]');
    if (!a) return;
    var e = a.getAttribute('data-ott-event');
    if (e != 'affiliate_click' && e != 'download' && e != 'store_click' && e != 'gift_hub_click' && e != 'cds_checkout_click' && e != 'cds_cta_click') e = a.hostname == 'theludarium.lemonsqueezy.com' ? 'store_click' : a.hostname == 'buy.stripe.com' ? 'cds_checkout_click' : '';
    if (!e) return;
    var p = { link_url: a.href };
    if (a.getAttribute('data-ott-game')) p.game = a.getAttribute('data-ott-game');
    if (a.getAttribute('data-ott-pos')) p.link_position = a.getAttribute('data-ott-pos');
    w.gtag('event', e, p);
  };
  // Outbound links open in a new tab (scripts/outbound-links.mjs does this for the built
  // HTML; this catches links that pages build in the browser).
  d.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href]');
    if (!a || a.target || !/^https?:$/.test(a.protocol) || /(^|\.)theludarium\.com$/i.test(a.hostname) || a.hostname == location.hostname) return;
    a.target = '_blank';
    if (!/\bnoopener\b/.test(a.rel)) a.rel = (a.rel + ' noopener').trim();
  }, true);
  d.addEventListener('click', ga, true);
  d.addEventListener('auxclick', function (ev) { if (ev.button == 1) ga(ev); }, true);

  if (n.globalPrivacyControl || n.doNotTrack == '1' || w.doNotTrack == '1' || !n.sendBeacon) return;
  var list = function (s) { return (s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); };
  var meta = function (k) { var m = d.querySelector('meta[name="ott:' + k + '"]'); return list(m && m.content); };
  var utm = new URLSearchParams(location.search).get('utm_source');
  var send = function (e, g) {
    if (!g.length) return;
    var b = { e: e, g: g, p: location.pathname };
    if (utm) b.u = utm;
    n.sendBeacon('/api/ott/e', JSON.stringify(b));
  };
  var games = meta('games');
  var click = function (ev) {
    var el = ev.target.closest && ev.target.closest('[data-ott-event]');
    var e = el && el.getAttribute('data-ott-event');
    if (e == 'download' || e == 'affiliate_click') {
      var g = list(el.getAttribute('data-ott-game'));
      send(e, g.length ? g : games);
    }
  };
  d.addEventListener('click', click, true);
  d.addEventListener('auxclick', function (ev) { if (ev.button == 1) click(ev); }, true);
  send('signup', meta('signup'));
  if (!games.length) return;
  var done, seen = 0, since = 0, timer;
  var engaged = function () { if (!done) { done = 1; clearTimeout(timer); send('view', games); } };
  var vis = function () {
    clearTimeout(timer);
    if (d.visibilityState == 'visible') { since = Date.now(); timer = setTimeout(engaged, 15e3 - seen); }
    else if (since) { seen += Date.now() - since; since = 0; }
  };
  w.addEventListener('scroll', function () {
    var r = d.documentElement.scrollHeight - w.innerHeight;
    if (r > 0 && w.scrollY / r >= 0.5) engaged();
  }, { passive: true });
  d.addEventListener('visibilitychange', vis);
  vis();
})(window, document, navigator);
