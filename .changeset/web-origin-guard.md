---
'@hyperwindmill/caretaker-cli': patch
'caretaker-desktop': patch
---

Security: the web server's main port now refuses requests and WebSocket connections that come from another web site. Before, a page open in the same browser could reach it. The app itself, the desktop app, programs that are not browsers and `https` reverse proxies that pass the public host name on keep working; a server opened over plain `http` on a public domain name, or a proxy that rewrites `Host` without setting `X-Forwarded-Host`, needs the new `caretaker-cli web --allowed-host <name>` or `CARETAKER_ALLOWED_HOSTS=<name>` (for the Docker image).
