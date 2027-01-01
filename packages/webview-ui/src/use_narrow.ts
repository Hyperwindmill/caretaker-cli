import { useSyncExternalStore } from 'react';

/** Too narrow for the chat and its panel side by side; the same width as in styles.css. */
const query = '(max-width: 1000px)';

const subscribe = (changed: () => void) => {
  const list = window.matchMedia(query);
  list.addEventListener('change', changed);
  return () => list.removeEventListener('change', changed);
};

export const useNarrow = (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
