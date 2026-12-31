import { useEffect, useState } from 'react';

/** Whether the user is in this window. True also while the focus is in one of
 *  its iframes, though the window itself is blurred then. */
export function useWindowFocus(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    // The focus reaches an iframe only after the blur.
    const read = () => setTimeout(() => setFocused(document.hasFocus() && !document.hidden));
    window.addEventListener('focus', read);
    window.addEventListener('blur', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      window.removeEventListener('focus', read);
      window.removeEventListener('blur', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, []);
  return focused;
}
