// The page stays where it is on a phone: only what is in it scrolls. The styles
// do most of it (styles.css, "A page that stays still"). This is for the
// keyboard, which on an iPhone covers the page instead of making it shorter: the
// browser then moves the whole page to show the field, title bar off the screen.

/** How much of the page is above the keyboard; undefined when there is none, or
 *  when it is the user who has enlarged the page. `page` is its whole height. */
export function heightAboveKeyboard(page: number, visible: { height: number; scale: number }): number | undefined {
  if (visible.scale > 1.01) return undefined;
  // Less than that is a browser's bar that comes and goes.
  return page - visible.height > 100 ? Math.round(visible.height) : undefined;
}

export function keepPageSteady(): void {
  const view = window.visualViewport;
  if (!view || !window.matchMedia('(pointer: coarse)').matches) return;
  const root = document.documentElement;
  let last: number | undefined;
  const follow = (): void => {
    const height = heightAboveKeyboard(root.clientHeight, view);
    if (height !== last) {
      last = height;
      if (height === undefined) {
        delete root.dataset.keyboard;
        root.style.removeProperty('--visible-height');
      } else {
        root.dataset.keyboard = '';
        root.style.setProperty('--visible-height', `${height}px`);
        document.activeElement?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    }
    if (view.scale <= 1.01 && (view.offsetTop > 0 || window.scrollY > 0)) window.scrollTo(0, 0);
  };
  view.addEventListener('resize', follow);
  view.addEventListener('scroll', follow);
}
