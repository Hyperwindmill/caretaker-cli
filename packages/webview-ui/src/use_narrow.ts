import { useSyncExternalStore } from 'react';

const matcher = (query: string) => {
  const subscribe = (changed: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener('change', changed);
    return () => list.removeEventListener('change', changed);
  };
  return (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
};

/** Too narrow for the chat and its panel side by side; the same width as in styles.css. */
export const useNarrow = matcher('(max-width: 1000px)');

/** Fingers, and most likely no keyboard. */
export const useTouch = matcher('(pointer: coarse)');

/** A phone, on its side too: the menu and the lists stay closed until asked for. */
export const usePhone = matcher('(max-width: 800px), (max-height: 500px) and (pointer: coarse)');
