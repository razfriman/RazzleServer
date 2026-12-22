// Runs before the game's own code. If any of that fails to load, as when the
// server restarts part way through, say so and load the page again once the
// server answers, instead of leaving an empty screen.
(() => {
  let failed = false;
  const again = () =>
    fetch('/', { cache: 'no-store' }).then(
      (r) => (r.ok ? location.reload() : setTimeout(again, 2000)),
      () => setTimeout(again, 2000),
    );
  addEventListener(
    'error',
    (e) => {
      if (failed || !(e.target instanceof HTMLScriptElement)) return;
      failed = true;
      const status = document.getElementById('server');
      if (status) status.textContent = 'The game did not load. Trying again…';
      setTimeout(again, 2000);
    },
    true,
  );
})();
