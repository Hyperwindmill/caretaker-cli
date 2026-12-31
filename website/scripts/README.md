# Screenshot scripts

`pnpm -F website screenshots` regenerates `website/public/screenshots/*.png` from the real web GUI. `capture.ts` seeds a throwaway `CARETAKER_HOME` with generic demo data (`seed.ts`, through the CLI's own store APIs), starts `caretaker-cli web` on a free port, drives the UI with Playwright at 1440×900 (2× scale, dark, `en-US`), then stops the server and deletes the home. The supervisor's shot runs against a scripted model (`fake_llm.ts`). The seed fetches the public ACP registry once, so it needs network access. Names after the command take only those shots: `pnpm -F website screenshots chat task`.

`pnpm -F website screenshots:board` does the same for the task board (`tasks-board*.png`): `board.ts` serves the board's page as it sits, over a stand-in for the database and the desktop API. Its Markdown libraries come from their CDNs.

`zed.png` is a capture of the real editor, made by hand.

Run both by hand when the UI changes, never in CI. First time only: `pnpm -F website exec playwright install chromium`, or set `CHROMIUM_PATH` to a browser you have.
