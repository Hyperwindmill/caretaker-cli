// The GUI's texts. One JSON per language, keys grouped by screen; English is
// the reference. Texts a model reads or that are saved stay out of here.
// Components use `useTranslation()`, plain modules `i18n.t()` — inside a
// function, never at import time, or the text stays in the starting language.

import i18next, { type TFunction } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json' with { type: 'json' };
import it from './locales/it.json' with { type: 'json' };

const resources = {
  en: { translation: en },
  // The build fails when a key is missing. A language kept by contributors can
  // drop the check: what it lacks is shown in English.
  it: { translation: it satisfies typeof en },
};

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
  }
}

export type Language = keyof typeof resources;

/** The language chosen in caretaker.json (`language`), which the web server
 *  writes on <html>. Null when none is chosen or caretaker has no such one. */
export function chosenLanguage(tag: string | undefined): Language | null {
  return tag !== undefined && Object.hasOwn(resources, tag) ? (tag as Language) : null;
}

const chosen = chosenLanguage(typeof document === 'undefined' ? undefined : document.documentElement.dataset.language);

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  resources,
  lng: chosen ?? 'en',
  fallbackLng: 'en',
  initAsync: false,
  // React escapes what it renders.
  interpolation: { escapeValue: false },
});
if (chosen) document.documentElement.lang = chosen;

/** For `Intl` and `toLocale…String`. Undefined (the browser's) until a language
 *  is chosen, else the browser's variant of it: it knows en-GB from en-US. */
export function dateLocale(): string | undefined {
  return chosen ? localeFor(chosen, navigator.languages) : undefined;
}

export function localeFor(language: Language, preferred: readonly string[]): string {
  return preferred.find((tag) => tag.split('-')[0] === language) ?? language;
}

export type { TFunction };
export default i18n;
