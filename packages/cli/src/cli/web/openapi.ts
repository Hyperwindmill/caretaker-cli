import { readFileSync } from 'node:fs';
import type { Hono } from 'hono';

import { openApiDocument, isDocumentedRoute } from '@hyperwindmill/caretaker-protocol';

/**
 * OpenAPI description of the project/task REST routes — the part of the web
 * server's API meant as a contract for external clients. The other `/api/*`
 * routes (voice, filesystem browser, UI state) are reachable the same way but
 * belong to the GUI and are deliberately left out.
 *
 * The document and its allowlist (`isDocumentedRoute`) live in the
 * `@hyperwindmill/caretaker-protocol` package (packages/protocol), shared with
 * the caretaker-tasks board and remote orchestrators; this module serves them.
 *
 * ponytail: hand-written, so it can drift from the handlers in server.ts.
 * openapi.test.ts fails when a documented path/method is not registered there;
 * request and response shapes are not checked. Upgrade path if that bites:
 * move the routes to @hono/zod-openapi (zod is already a dependency).
 */
export { openApiDocument, isDocumentedRoute };

/** Routes that describe the API rather than expose data: served without a
 *  token on the API port too, or Swagger UI's Authorize could never load. */
export const OPENAPI_PUBLIC_PATHS = ['/api/openapi.json', '/api/docs'];

// Pinned; the assets come from a CDN, so the page needs network access. The
// JSON document above does not.
const SWAGGER_UI = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14';

const DOCS_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Caretaker API</title>
<link rel="stylesheet" href="${SWAGGER_UI}/swagger-ui.css">
</head>
<body>
<div id="ui"><p style="font-family:sans-serif;padding:1rem">Loading the API explorer needs network access. The description itself is at <a href="/api/openapi.json">/api/openapi.json</a>.</p></div>
<script src="${SWAGGER_UI}/swagger-ui-bundle.js"></script>
<script>
  window.SwaggerUIBundle && SwaggerUIBundle({ url: '/api/openapi.json', dom_id: '#ui', persistAuthorization: true });
</script>
</body>
</html>`;

/** Same guarded read as cli/index.ts: package.json is not always shipped next
 *  to dist/ (the desktop bundle), and that must only degrade the version. */
function cliVersion(): string {
  try {
    return (
      JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }
    ).version;
  } catch {
    return '0.0.0';
  }
}

export function registerOpenApi(app: Hono): void {
  const version = cliVersion();
  app.get('/api/openapi.json', (c) => c.json(openApiDocument(version)));
  app.get('/api/docs', (c) => c.html(DOCS_HTML));
}
