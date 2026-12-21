// The page keeps one size, like a game: pinching, double-tapping and zoom keys
// do nothing. Settings has the interface size for anyone who wants it larger.
// The style sheet's touch-action stops most touch zooming; this is for the rest.
const live = { passive: false, capture: true };
/** A trackpad pinch arrives as a wheel turned with Ctrl held. */
addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), live);
/** Safari has pinch events of its own. */
for (const type of ['gesturestart', 'gesturechange'])
  addEventListener(type, (e) => e.preventDefault(), live);
addEventListener('touchmove', (e) => e.touches.length > 1 && e.cancelable && e.preventDefault(), live);
/** Ctrl or Cmd with 0 still works, for a page that was zoomed before it opened. */
addEventListener(
  'keydown',
  (e) => {
    if ((e.ctrlKey || e.metaKey) && /^(Equal|Minus|NumpadAdd|NumpadSubtract)$/.test(e.code))
      e.preventDefault();
  },
  true,
);

export {};
