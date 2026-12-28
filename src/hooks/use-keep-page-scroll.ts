import { useLayoutEffect } from 'react';

/**
 * Safari scrolls the page behind a sheet to show the field that takes the focus,
 * and neither the scroll lock nor closing the keyboard undoes it. While `active`
 * this remembers where the page was, and puts it back when the sheet closes.
 */
export const useKeepPageScroll = (active: boolean) => {
  useLayoutEffect(() => {
    if (!active) return;
    const { pathname } = window.location;
    const top = window.scrollY;
    return () => {
      // The sheet took the person to another page, which has its own position.
      if (window.location.pathname !== pathname || window.scrollY === top) return;
      // `instant`: the page has `scroll-behavior: smooth`.
      window.scrollTo({ top, behavior: 'instant' });
    };
  }, [active]);
};
