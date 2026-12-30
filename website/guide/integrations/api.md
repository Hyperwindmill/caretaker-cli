# REST API & tokens

The web server's REST routes, the same ones the app uses, can be opened to scripts and other programs on a **second port that always asks for a token**. It is off by default.

In **Settings → API**, set the port and create a token. The token is shown **once**; only its hash is stored (in `~/.caretaker/api.json`). Send it on every request:

```bash
curl -H "Authorization: Bearer ctk_…" http://127.0.0.1:4000/api/projects
```

A missing or wrong token gets `401`. Revoking a token takes effect at once.

## Documentation of the routes

The project and task routes are described by an **OpenAPI 3.1** document at `/api/openapi.json`, with an interactive explorer at `/api/docs` (its **Authorize** button takes the token). Both are served without a token, since they return no data. The explorer loads its assets from a CDN; the JSON document works offline and imports into any OpenAPI tool.

## What to know

- **Two ports, two jobs.** The main port (the app) has no authentication: keep it on loopback or behind an authenticating proxy. The API port serves only REST routes (no app, no WebSocket, not the token settings) and asks every caller for the token, local ones included. It is the one you can publish.
- **Plain HTTP.** The API port has no TLS. Across a network you do not trust, put a TLS-terminating proxy in front of it.
- **A token is full access** to those routes, including creating projects and tasks. A project can carry bootstrap commands, so treat a token like access to your machine.
- **Errors and notes are in English.** An error, or a note caretaker writes on a task, may come with a `code` and `params` next to its text, for a client that wants to show it in another language. Rely on the HTTP status, not on the wording.
- **Port and address.** The saved port is used by `caretaker web` and by the desktop app, whose main port changes at every launch while this one stays fixed. `--api-port` overrides it for one run. The API listens on the web server's address (`--host`, default `127.0.0.1`); `--api-host 0.0.0.0` makes it reachable from other machines.
