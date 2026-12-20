import { decrypt, encrypt } from '../../lib/encryption.js';
import type { LedgerRecord, OrchestratorConfig, OrchestratorPolicy } from '../../store/orchestrator.js';
import { sameHost } from './voice_proxy.js';
import { validateEndpoint, clampPollSeconds } from '@hyperwindmill/caretaker-protocol';

// The protocol itself (envelopes, endpoint rules) lives in @hyperwindmill/caretaker-protocol,
// shared with the caretaker-tasks board and with orchestrators; this module keeps the ledger
// and the settings, which are this executor's own.
export {
  PROTOCOL_VERSION,
  MAX_BODY_BYTES,
  validateEndpoint,
  clampPollSeconds,
  endpointUrl,
  parseMessage,
  needsApproval,
} from '@hyperwindmill/caretaker-protocol';
export type { RemoteMessage } from '@hyperwindmill/caretaker-protocol';

export const LEDGER_SIZE = 500;

export interface ConfigInput {
  enabled: boolean;
  name: string;
  endpoint: string;
  /** Blank or absent keeps the stored token; `null` removes it. */
  token?: string | null;
  pollSeconds: unknown;
  policy: unknown;
}

export interface MessageSummary {
  id: string;
  method: string;
  path: string;
  receivedAt: string;
  state: LedgerRecord['state'];
  status?: number;
  resolvedAt?: string;
  delivered: boolean;
  /** Present on pending records only; any `repositoryToken` key is masked. */
  body?: unknown;
}

/**
 * Boot recovery: every `applying` record becomes `done` with a 500 result
 * and its request body removed.
 */
export function recoverLedger(records: LedgerRecord[], now: Date): LedgerRecord[] {
  const interruptedBody = encrypt(JSON.stringify({ error: 'Interrupted by a restart; outcome unknown.' }));
  const resolvedAt = now.toISOString();
  return records.map((r) => {
    if (r.state !== 'applying') return r;
    const { body: _removed, ...rest } = r;
    return {
      ...rest,
      state: 'done',
      result: { status: 500, body: interruptedBody },
      resolvedAt,
    };
  });
}

/**
 * Keeps every record that is not (done && delivered), then the newest
 * done+delivered ones until the total is LEDGER_SIZE. Order preserved.
 */
export function trimLedger(records: LedgerRecord[]): LedgerRecord[] {
  if (records.length <= LEDGER_SIZE) return records;
  let pinned = 0;
  let deliveredTotal = 0;
  for (const r of records) {
    if (r.state === 'done' && r.delivered) deliveredTotal++;
    else pinned++;
  }
  const keepDelivered = Math.max(0, LEDGER_SIZE - pinned);
  let toDrop = Math.max(0, deliveredTotal - keepDelivered);
  if (toDrop === 0) return records;

  return records.filter((r) => {
    if (r.state === 'done' && r.delivered && toDrop > 0) {
      toDrop--;
      return false;
    }
    return true;
  });
}

/**
 * Applies settings-save rules. A blank token keeps the stored blob unless the
 * endpoint host changed (in which case the token is dropped and `purgeLedger` is true).
 */
export function mergeConfigSave(
  saved: OrchestratorConfig,
  input: ConfigInput,
): { config: OrchestratorConfig; purgeLedger: boolean } | { error: string } {
  const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
  if (endpoint !== '') {
    const err = validateEndpoint(endpoint);
    if (err) return { error: err };
  }

  const hostChanged = saved.endpoint !== endpoint && !sameHost(saved.endpoint, endpoint);
  const typedToken = typeof input.token === 'string' ? input.token.trim() : '';
  const token =
    typedToken !== '' ? typedToken : hostChanged || input.token === null ? '' : saved.token;
  const policy: OrchestratorPolicy =
    input.policy === 'auto' || input.policy === 'approve' ? input.policy : 'approve';

  return {
    config: {
      enabled: Boolean(input.enabled),
      name: typeof input.name === 'string' ? input.name.trim() : '',
      endpoint,
      token,
      pollSeconds: clampPollSeconds(input.pollSeconds),
      policy,
      instanceId: saved.instanceId,
    },
    purgeLedger: hostChanged,
  };
}

function maskSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(maskSecrets);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = k === 'repositoryToken' ? '••••' : maskSecrets(v);
    }
    return out;
  }
  return value;
}

/**
 * Returns ledger records as view summaries (newest first).
 * Request body is included only for `pending` records, with `repositoryToken` masked.
 */
export function summarizeLedger(records: LedgerRecord[]): MessageSummary[] {
  const out: MessageSummary[] = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    const summary: MessageSummary = {
      id: r.id,
      method: r.method,
      path: r.path,
      receivedAt: r.receivedAt,
      state: r.state,
      ...(r.result ? { status: r.result.status } : {}),
      ...(r.resolvedAt ? { resolvedAt: r.resolvedAt } : {}),
      delivered: r.delivered,
    };
    if (r.state === 'pending' && r.body !== undefined) {
      try {
        summary.body = maskSecrets(JSON.parse(decrypt(r.body)));
      } catch {
        // Ignore unreadable body
      }
    }
    out.push(summary);
  }
  return out;
}

/** A result recorded and not yet acknowledged by a 2xx /poll. */
export function isUndeliveredResult(r: LedgerRecord): boolean {
  return r.state === 'done' && !r.delivered && r.result !== undefined;
}
