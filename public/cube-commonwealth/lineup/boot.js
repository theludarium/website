// First paint for the Cube drafts pages. A same-origin file with no imports, loaded in the head before the page paints.
// It only sets attributes on <html> that base.css already knows. It stores nothing and sends nothing.
// Spec: docs/drafts/PAGES.md sections 3.3, 5.8 and 7.2.
(function () {
  var root = document.documentElement;
  // The site's saved theme choice, so there is no flash. The bar tint follows it. A page that set its own stays.
  try {
    var saved = localStorage.getItem('theme');
    if (!root.dataset.theme && (saved === 'light' || saved === 'dark')) {
      root.dataset.theme = saved;
      var tint = saved === 'dark' ? '#1c140f' : '#2b1e16';
      document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta) {
        meta.content = tint;
      });
    }
  } catch (e) {}
  // A link that names a draft hides the home content at once. Only "is a draft named" is read here, never a value.
  function view() {
    root.dataset.drView = /[#&]d=/.test(location.hash) ? 'draft' : 'home';
  }
  view();
  addEventListener('hashchange', view);
  addEventListener('popstate', view);
  // The installed app has no browser bar.
  if (navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)) {
    root.dataset.drStandalone = '';
  }
})();
