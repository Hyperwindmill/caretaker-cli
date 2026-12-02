# caretaker website (GitHub Pages) — design

## Intent

caretaker has grown past what a README can carry: it is at once the landing page and a
20-section manual. A documentation site on GitHub Pages gives three audiences what each needs:
a developer choosing an agent harness (what is it, why this one), a teammate who has to install
it (get started), and someone curious about autonomous tasks (how they work). The model is the
sibling project's site (`../query-morph/website`, VitePress, default theme).

## Goals

- A VitePress site at `https://hyperwindmill.github.io/caretaker-cli/`: a landing page plus a
  guide split by topic, with real screenshots of the app.
- Visual identity from the app: the caretaker blue as the brand colour.
- The README slims down to a pitch and points to the site; the site becomes the user manual.
- Deployed automatically on every push to `main` that touches the site.

## Non-goals

- No custom theme, layout or components beyond the default VitePress theme. A graphic
  restyling may come later as separate work, possibly done elsewhere.
- No site translation: English only, like every doc in the repo.
- No product change. Claude Code's deprecation is stated on the site only. An in-app
  "deprecated" label is separate work.
- No versioned docs: the site describes `main`. It can run ahead of the npm release; keeping
  that acceptable is the maintainer's call.

## Anti-goals

- Pages that promise behaviour the code does not have. Where the README lags the code, the code
  wins, and claims are checked against the code and `CLAUDE.md`, not copied blindly.
- Product names from the maintainer's job or personal agents anywhere: examples, screenshots and
  demo data use generic names only (`acme-api`, `Reviewer`, …).
- Mockups passed off as the app: every screenshot is the real UI.

## Approaches

**Where the site lives.**
- **A. `website/` as a pnpm workspace member (chosen).** One lockfile, `pnpm -F website …`.
  Costs: adding `website` to `pnpm-workspace.yaml`, naming the scripts `docs:*` so
  `pnpm -r build` skips the site, and listing the package in `.changeset/config.json` `ignore`
  so it is never versioned with the five packages.
- B. A standalone `website/` with its own lockfile (like query-morph's npm setup). Rejected: two
  lockfiles in a pnpm repo are friction, and pnpm resolves upward to the workspace root.
- C. VitePress inside `docs/`. Rejected: `docs/` holds internal specs and plans that would each
  need excluding.

**When it deploys.**
- **Every push to `main` touching `website/**` (chosen)**, plus manual `workflow_dispatch`.
  Docs fixes ship at once. The site may describe unreleased features, and the maintainer owns that.
- Release tags `v*` only. Rejected by the maintainer.

## Design

**Package** — `website/package.json`: `name: "website"`, `private: true`, devDependency
`vitepress` (same major as query-morph's, `^1.6.x`), scripts `docs:dev`, `docs:build`,
`docs:preview`. `pnpm-workspace.yaml` gains `- 'website'`. `.changeset/config.json`
`ignore: ["website"]`.

**Config** — `website/.vitepress/config.ts`, modelled on query-morph's: `base: '/caretaker-cli/'`,
title `caretaker`, sitemap, logo and favicon from `packages/cli/assets/caretaker.png` (copied
into `website/public/`), nav (Guide, Reference, GitHub, npm), the sidebar below, local search.

**Theme** — `website/.vitepress/theme/index.ts` extends the default theme and imports
`custom.css`, which sets only `--vp-c-brand-1/2/3` (and soft variants) from the app's blue
`oklch(0.55 0.22 250)` (`packages/webview-ui/src/styles.css` `--primary-blue`), with lighter
values under `.dark` so contrast holds in both modes.

**Landing** — `website/index.md`, `layout: home`:
- hero: name `caretaker`; text "A home for your agents — terminal, web, desktop, VSCode.";
  tagline: the README's own line "Yet another agent harness. Yes — but built the way I want one
  to be."; image: the logo; actions: **Get started** (brand) → getting started,
  **Autonomous tasks** → that page, **GitHub** → the repo.
- a large screenshot of the chat with the agent sidebar;
- a feature grid of 6–8 items, each linking to its page (bring your own keys, closed by
  default, autonomous tasks, plugins & MCP, Docker isolation, voice, scheduler & services,
  integrations);
- a second screenshot: a task with its checklist and review cycle.

**Guide** (`website/guide/…`, one page per line):

| Section | Pages |
|---|---|
| Introduction | Getting started (npm, desktop installers, from source, Docker image) · Surfaces (web, desktop, TUI, VSCode, headless) · Core concepts (agent identities, tool policy and confirm gate, prelude, filesystem sandbox) |
| Providers | OpenAI-compatible (BYOK) · ACP agents · Claude Code (**Deprecated**) |
| Extending | Plugins, skills & commands · MCP servers · Sub-agents |
| Autonomous work | Projects & tasks (planning, worktrees, review gate) · Docker isolation · Shared project file (`.caretaker/project.json`) · Services & scheduler · Email · Email triage · Telegram |
| Voice & desktop | Voice mode · Desktop assistant |
| Integrations | REST API & tokens · Remote orchestration · Orchestration protocol (from `docs/orchestration-protocol.md`) · Use from Claude Code (`caretaker-cli mcp`, `config claude`) |
| Reference | Built-in tools · CLI commands · Files under `~/.caretaker` |

**Claude Code page** — a `::: warning Deprecated` box at the top: it still works and is
supported for now, but new setups should use ACP with `@agentclientprotocol/claude-agent-acp`
(installable from the ACP registry in the provider form), followed by a short migration section
(create an ACP provider from the registry preset, point the agent at it; what differs: the
permission handling, `permissionMode`/`strictMcp` are claude-code-only). The page otherwise
documents current behaviour for existing users.

**Content source** — each page starts from the matching README section, split and rewritten for
a reader arriving cold, and checked against `CLAUDE.md` and the code. Per-page provenance is
listed in the plan so a reviewer can check claims.

**Screenshots** — taken from the real web GUI (identical to the desktop app's content) against a
throwaway `CARETAKER_HOME` seeded with generic demo data: agents, a project, tasks in different
states, and a chat session written as JSONL records, so no model call is needed. Captured with
Playwright at a fixed viewport as PNG into `website/public/screenshots/`. Minimum set: chat with
the agent sidebar (landing hero), task with checklist and review (landing), agent settings with
the tool picker (core concepts), provider form with the ACP registry (providers), project form
(projects & tasks), Services (scheduler), Voice settings (voice).

*Builder's calls, settled in the design:*
- The seed and capture scripts are committed (`website/scripts/`) with one documented command
  (`pnpm -F website screenshots`), so the images can be regenerated when the UI changes. They run
  by hand, never in CI. `playwright` is a `website` devDependency: installing the package does
  not download browsers (pnpm runs no lifecycle scripts outside `allowBuilds`), and the Pages job
  never runs the capture.
- The ACP registry shot seeds `~/.caretaker/cache/acp-registry.json` from a live fetch of the
  public registry at seeding time. The capture itself is then offline. The Voice shot uses an
  endpoint-engine config with a non-loopback endpoint, so no Docker- or install-dependent block
  appears.
- The site ships in one piece: the first deploy carries every page and the full screenshot set.

**Deploy** — `.github/workflows/pages.yml`: on `push` to `main` with `paths: ['website/**',
'.github/workflows/pages.yml']` and `workflow_dispatch`; pnpm setup as in `ci.yml`,
`pnpm install --frozen-lockfile`, `pnpm -F website docs:build`, `.nojekyll`,
`actions/upload-pages-artifact` + `actions/deploy-pages`, `permissions: pages: write,
id-token: write`, `concurrency: group: pages`. **Prerequisite the maintainer does by hand:**
Settings → Pages → Source: GitHub Actions (Pages is not enabled on the repo today).

**README after** — logo, badges, the pitch paragraph, the surfaces in five lines, Install, a
prominent link to the site, then From source (development), Layout, Contributing, Security,
License, Status. Every removed section exists on the site. The orchestration protocol doc stays
in `docs/` (the site page includes or mirrors it).

**Docs convention** — `CLAUDE.md`'s "Keep the docs in sync" rule changes from `README.md` to the
site (`website/`) for user-facing behaviour; `CLAUDE.md` gains a short note on the site package,
its scripts and the deploy workflow.

## Left to the builder

Exact feature-grid wording and icons, page prose, sidebar collapse state, the exact light/dark
brand shades (contrast-checked), demo data contents within the generic-names rule, how the
protocol page reuses `docs/orchestration-protocol.md` (include vs copy).
