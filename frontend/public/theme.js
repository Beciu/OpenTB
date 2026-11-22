// Loaded by index.html before the app (a file, not inline, so the
// Content-Security-Policy in nginx.conf.template can forbid inline scripts).
// Paint in the stored theme from the first frame. Settings live in
// the zustand persist blob; a bad/absent value just means dark.
try {
  var colors = { dark: '#1c2027', light: '#F4F6F9', amoled: '#000000' };
  var s = JSON.parse(localStorage.getItem('opentb-settings') || '{}');
  var t = s && s.state && colors[s.state.theme] ? s.state.theme : 'dark';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')
    .setAttribute('content', colors[t]);
} catch (e) { document.documentElement.dataset.theme = 'dark'; }
