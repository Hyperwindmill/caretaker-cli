// The tray menu's texts, in the language chosen in Settings → General; English
// until one is chosen.

import fs from "node:fs";
import path from "node:path";

const en = { show: "Show", hide: "Hide", quit: "Quit" };
const it: typeof en = { show: "Mostra", hide: "Nascondi", quit: "Esci" };

/** `language` of `<dataDir>/caretaker.json`. Never throws. */
export function readLanguage(dataDir: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, "caretaker.json"), "utf-8"))?.language;
  } catch {
    return undefined;
  }
}

export function trayTexts(language: unknown): typeof en {
  return language === "it" ? it : en;
}
