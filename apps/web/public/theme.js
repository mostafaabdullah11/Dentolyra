/* Applies the saved colour theme before the first paint, so a dark screen never flashes white.
   Same rules as src/lib/theme.ts: "light", "dark", or (nothing saved) the device's own setting. */
(function () {
  try {
    var choice = localStorage.getItem('clinic.theme');
    var dark = choice === 'dark' || (choice !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (e) {
    /* storage switched off: the light theme of the style sheet */
  }
})();
