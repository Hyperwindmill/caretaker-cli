// Caretaker remote orchestration, protocol v1: the executor (a Caretaker web server, a
// caretaker-tasks board, or anything else that speaks it) calls the orchestrator, never the
// other way round. It registers, then polls: each poll carries the results it has not delivered
// yet and gets back REST envelopes to apply to its own project and task routes.
// Specification: docs/orchestration-protocol.md in the caretaker-cli repository.
//
// Plain ES module with no imports and no platform API beyond URL, so a page can ship it as is
// (the caretaker-tasks board does). Types are JSDoc; the package publishes them as .d.ts.

export const PROTOCOL_VERSION = 1;

/** The largest response body an executor delivers as a result; past it the result is a 413. */
export const MAX_BODY_BYTES = 1_048_576;

/** HTTP methods an envelope may carry. Anything else is answered 400. */
export const MESSAGE_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

/**
 * @typedef {'approve' | 'auto'} OrchestratorPolicy
 * `approve`: reads apply at once, writes wait for a person. `auto`: everything allowed applies.
 */

/**
 * @typedef {object} RemoteMessage A REST envelope sent by the orchestrator.
 * @property {string} id Non-empty; the executor applies an id at most once.
 * @property {string} method One of MESSAGE_METHODS.
 * @property {string} path Pathname plus optional query, starting with a single `/`.
 * @property {unknown} [body] JSON body.
 */

/**
 * @typedef {object} MessageResult What the executor answers for one message, on its next poll.
 * @property {string} id The message id.
 * @property {number} status The route's HTTP status, or 400 / 403 / 404 / 413 / 500 of the executor's own.
 * @property {unknown} body The parsed JSON response, plain text, or null. Executor errors are `{ error }`.
 */

/**
 * @typedef {object} HealthResponse `GET {endpoint}/health`: no side effects, same token as the rest.
 * @property {true} ok
 * @property {number} protocol Must equal PROTOCOL_VERSION.
 * @property {string} [name] The orchestrator's display name.
 */

/**
 * @typedef {object} RegisterRequest `POST {endpoint}/register`: an idempotent upsert by instanceId.
 * @property {number} protocol PROTOCOL_VERSION.
 * @property {string} instanceId A UUID the executor generates once and keeps.
 * @property {string} name A label the user can change.
 * @property {string} version The executor's version (`0.47.0`; a caretaker-tasks board adds `-tasks`).
 */

/**
 * @typedef {object} RegisterResponse
 * @property {true} ok
 * @property {string} [name] The orchestrator's display name.
 */

/**
 * @typedef {object} PollRequest `POST {endpoint}/poll`. A 2xx answer acknowledges every result sent.
 * @property {string} instanceId
 * @property {MessageResult[]} results Every result not delivered yet.
 */

/**
 * @typedef {object} PollResponse A 401, 403, 404 or 409 makes the executor register again.
 * @property {RemoteMessage[]} messages Applied in array order. Keep offering one until its result arrives.
 */

/**
 * @typedef {{ id: string, error: string }} MessageError A message with an id that cannot be applied: answer 400 with `{ error }`.
 */

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]', '::1'];

/**
 * An orchestrator base URL is valid when it is https, or http on this computer, and carries no
 * credentials.
 * @param {string} endpoint
 * @returns {string | null} null when valid, else why not.
 */
export function validateEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return 'The endpoint must be a valid URL.';
  }
  if (url.username || url.password) return 'The endpoint must not contain credentials.';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && LOOPBACK.includes(url.hostname.toLowerCase())) return null;
  return 'Only https:// endpoints are allowed (http:// only for localhost, 127.0.0.1 or [::1]).';
}

/**
 * The poll interval, in seconds: 5 to 3600, 15 when unusable.
 * @param {unknown} value
 * @returns {number}
 */
export function clampPollSeconds(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(3600, Math.max(5, Math.round(n))) : 15;
}

/**
 * `{endpoint}/{call}`, trailing slashes of the endpoint dropped.
 * @param {string} endpoint
 * @param {'health' | 'register' | 'poll'} call
 * @returns {string}
 */
export function endpointUrl(endpoint, call) {
  return `${(typeof endpoint === 'string' ? endpoint : '').replace(/\/+$/, '')}/${call}`;
}

/**
 * Reads one entry of a poll's `messages`.
 * - null: no usable id; drop it, it cannot be answered.
 * - `{ id, error }`: answer 400.
 * - else the message, method upper-cased and path normalized (dot segments resolved), so an
 *   allowlist check on the result cannot be walked around.
 * @param {unknown} raw
 * @returns {RemoteMessage | MessageError | null}
 */
export function parseMessage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = /** @type {Record<string, unknown>} */ (raw);
  if (typeof r.id !== 'string' || !r.id) return null;
  const id = r.id;
  if (typeof r.method !== 'string') return { id, error: 'Message method must be a string.' };
  const method = r.method.toUpperCase();
  if (!MESSAGE_METHODS.includes(method)) return { id, error: `Unsupported HTTP method: ${method}` };
  if (typeof r.path !== 'string' || !r.path.startsWith('/') || r.path.startsWith('//')) {
    return { id, error: 'Message path must start with a single /.' };
  }
  let url;
  try {
    url = new URL(r.path, 'http://x');
  } catch {
    return { id, error: 'Invalid message path.' };
  }
  if (url.origin !== 'http://x' || !url.pathname.startsWith('/')) return { id, error: 'Invalid message path.' };
  /** @type {RemoteMessage} */
  const message = { id, method, path: `${url.pathname}${url.search}` };
  if (r.body !== undefined) message.body = r.body;
  return message;
}

/**
 * Whether a message waits for a person before it applies. Only `auto` lets writes through;
 * an unknown policy counts as `approve`.
 * @param {unknown} policy
 * @param {string} method
 * @returns {boolean}
 */
export function needsApproval(policy, method) {
  return policy !== 'auto' && String(method).toUpperCase() !== 'GET';
}
