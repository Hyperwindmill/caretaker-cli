# Screenshot scripts

`pnpm -F website screenshots` regenerates `website/public/screenshots/*.png` from the real web GUI. `capture.ts` seeds a throwaway `CARETAKER_HOME` with generic demo data (`seed.ts`, through the CLI's own store APIs), starts `caretaker-cli web` on a free port, drives the UI with Playwright at 1440×900 (2× scale, dark, `en-US`), then stops the server and deletes the home. The seed fetches the public ACP registry once, so it needs network access. Run it by hand when the UI changes. It never runs in CI. First time only: `pnpm -F website exec playwright install chromium`.
