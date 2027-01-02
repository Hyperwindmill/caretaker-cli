// The main process's own texts (tray menu, dialog), in the language chosen in Settings → General; English
// until one is chosen.

import fs from "node:fs";
import path from "node:path";

const en = {
  show: "Show",
  hide: "Hide",
  quit: "Quit",
  unsaved: "Some files have changes that are not saved.",
  stay: "Go back",
  leave: "Close without saving",
};
const it: typeof en = {
  show: "Mostra",
  hide: "Nascondi",
  quit: "Esci",
  unsaved: "Alcuni file hanno modifiche non salvate.",
  stay: "Torna indietro",
  leave: "Chiudi senza salvare",
};

/** One setting of `<dataDir>/caretaker.json`. Never throws. */
export function readSetting(dataDir: string, key: "language" | "theme" | "desktopPort"): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, "caretaker.json"), "utf-8"))?.[key];
  } catch {
    return undefined;
  }
}

export function trayTexts(language: unknown): typeof en {
  return language === "it" ? it : en;
}
