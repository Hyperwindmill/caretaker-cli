---
"caretaker-desktop": minor
"webview-ui": minor
"caretaker-types": minor
"@hyperwindmill/caretaker-cli": minor
---

The Caretaker inside the desktop app can be opened from a phone. **Settings → Desktop → From your phone** gives the app a port that stays the same, in place of a new one at every start, so that `tailscale serve` or a proxy of yours can point to it. The app still answers only on its own computer.
