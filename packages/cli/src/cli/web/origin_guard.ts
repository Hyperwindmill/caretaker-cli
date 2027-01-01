import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';

/**
 * Keeps other web sites out of the main port, which has no authentication: a
 * page the user visits can reach `127.0.0.1` too, so being bound to loopback
 * does not stop it. Two ways in, both closed here:
 *
 *  - cross-site: the page opens the WebSocket (no CORS applies to it) or sends
 *    a "simple" POST. The browser names the page in `Origin`, which must be
 *    the address the request was sent to.
 *  - DNS rebinding: the page's own domain is made to resolve to this machine,
 *    so `Origin` and `Host` agree. A public domain name is therefore refused
 *    over plain http unless `--allowed-host` (or `CARETAKER_ALLOWED_HOSTS`, for
 *    the Docker image) names it. Over https the
 *    certificate already proves the name, so a reverse proxy needs nothing.
 *
 * Clients that are not browsers send no `Origin` and are not affected.
 */

type Fetch = (req: Request, ...rest: any[]) => Response | Promise<Response>;

/** What the decision reads, from a fetch `Headers` or a Node upgrade request. */
export interface OriginFacts {
  host?: string | null;
  forwardedHost?: string | null;
  origin?: string | null;
  secFetchSite?: string | null;
}

/** `example.com:3000` → URL (lowercase, default port dropped), or null. */
function hostUrl(host: string | null | undefined, protocol = 'http:'): URL | null {
  if (!host || /[/?#@\\\s]/.test(host)) return null;
  try {
    return new URL(`${protocol}//${host}`);
  } catch {
    return null;
  }
}

/** A name no public DNS record can point here: an IP address, `localhost`, a
 *  single-label name (a compose service, a LAN host) or an mDNS one. */
function cannotBeRebound(hostname: string): boolean {
  return (
    isIP(hostname.replace(/^\[|\]$/g, '')) !== 0 ||
    !hostname.replace(/\.$/, '').includes('.') ||
    /\.(localhost|local)\.?$/.test(hostname)
  );
}

/** Host names from `--allowed-host` and `CARETAKER_ALLOWED_HOSTS` (separated by
 *  commas or spaces). A pasted address counts too: scheme, port and path go. */
export function parseAllowedHosts(flag: string[] = [], env = process.env.CARETAKER_ALLOWED_HOSTS): string[] {
  return [...flag, env ?? '']
    .flatMap((v) => v.split(/[\s,]+/))
    .map((v) => hostUrl(v.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, ''))?.hostname ?? '')
    .filter(Boolean);
}

/** Why the request is refused, or null when it may pass. `allowedHosts` are
 *  host names, without scheme or port. */
export function originRefusal(facts: OriginFacts, allowedHosts: string[] = []): string | null {
  const allowed = (hostname: string) => allowedHosts.some((h) => h.toLowerCase() === hostname);
  const trustedName = (hostname: string) => allowed(hostname) || cannotBeRebound(hostname);
  const unknownHost = (hostname: string) =>
    `Host "${hostname}" is not allowed. If this is your server, start it with --allowed-host ${hostname} or CARETAKER_ALLOWED_HOSTS=${hostname}`;

  if (!facts.origin) {
    const host = hostUrl(facts.host);
    if (!host) return 'Missing or malformed Host header.';
    // Browsers send Sec-Fetch-Site only over https and to loopback, never to a
    // rebound http name, and a page cannot set it.
    return trustedName(host.hostname) || facts.secFetchSite ? null : unknownHost(host.hostname);
  }

  let origin: URL;
  try {
    origin = new URL(facts.origin);
  } catch {
    return `Origin "${facts.origin}" is not allowed.`; // includes "null"
  }
  if (allowed(origin.hostname) || facts.secFetchSite === 'same-origin') return null;
  // A proxy may rewrite Host and keep the public one in X-Forwarded-Host. A
  // cross-site page cannot add that header without a preflight, never granted.
  const sameHost = [facts.host, facts.forwardedHost].some((h) => hostUrl(h, origin.protocol)?.host === origin.host);
  if (!sameHost) {
    return `Origin "${facts.origin}" is not allowed. If this is your server, start it with --allowed-host ${origin.hostname} or CARETAKER_ALLOWED_HOSTS=${origin.hostname}`;
  }
  return origin.protocol === 'https:' || trustedName(origin.hostname) ? null : unknownHost(origin.hostname);
}

/** Plugin pages run in an iframe without an origin of its own, so the browser
 *  names it "null" when it loads their files. Those files are read-only and
 *  sit under an unguessable plugin id (see plugin_ui.ts); Host is still checked. */
function isPluginPageLoad(req: Request): boolean {
  return (
    req.method === 'GET' &&
    req.headers.get('origin') === 'null' &&
    new URL(req.url).pathname.startsWith('/plugin-ui/')
  );
}

/** What a phone asks for when the page is put on its home screen. iOS does it
 *  outside the page, without the headers that tell a browser, so over a public
 *  name it would be refused and the app left with no icon. They are the same
 *  files for everyone, in the public repository: nothing to protect. */
const INSTALL_FILES = new Set([
  '/manifest.webmanifest',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable.png',
]);

function isInstallFile(req: Request): boolean {
  return (req.method === 'GET' || req.method === 'HEAD') && INSTALL_FILES.has(new URL(req.url).pathname);
}

export function guardWebFetch(appFetch: Fetch, allowedHosts?: string[]): Fetch {
  return (req, ...rest) => {
    if (isInstallFile(req)) return appFetch(req, ...rest);
    const refusal = originRefusal(
      {
        host: req.headers.get('host'),
        forwardedHost: req.headers.get('x-forwarded-host'),
        origin: isPluginPageLoad(req) ? null : req.headers.get('origin'),
        secFetchSite: req.headers.get('sec-fetch-site'),
      },
      allowedHosts,
    );
    if (refusal) return Response.json({ error: refusal }, { status: 403 });
    return appFetch(req, ...rest);
  };
}

/** The same decision for a WebSocket upgrade, which never reaches the app. */
export function upgradeRefusal(headers: IncomingHttpHeaders, allowedHosts?: string[]): string | null {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return originRefusal(
    {
      host: headers.host,
      forwardedHost: one(headers['x-forwarded-host']),
      origin: headers.origin,
      secFetchSite: one(headers['sec-fetch-site']),
    },
    allowedHosts,
  );
}
