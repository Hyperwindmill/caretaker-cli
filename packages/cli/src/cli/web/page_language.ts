/** The GUI's page with the language of caretaker.json on <html>, where the view
 *  reads it before its first render (webview-ui `i18n/index.ts`). The value comes
 *  from a file anyone can edit: only a plain language code reaches the HTML. */
export function pageInLanguage(html: string, language: unknown): string {
  if (typeof language !== 'string' || !/^[a-z]{2,3}$/.test(language)) return html;
  return html.replace('<html ', `<html data-language="${language}" `);
}

/** The same for the theme (webview-ui `index.html` and `theme.ts`); without one
 *  the page follows the system. Not for VSCode, where the editor decides. */
export function pageInTheme(html: string, theme: unknown): string {
  return theme === 'light' || theme === 'dark' ? html.replace('<html ', `<html data-chosen-theme="${theme}" `) : html;
}
