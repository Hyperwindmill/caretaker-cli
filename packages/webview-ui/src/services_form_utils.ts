import type { ServiceConfig } from 'caretaker-types';
import i18n from './i18n/index.js';

/** Enabled `email` records that can both read (IMAP) and send (SMTP) — what a triage run needs. */
export function triageAccountOptions(services: ServiceConfig[], agentId: string): ServiceConfig[] {
  return services.filter(
    s =>
      s.type === 'email' &&
      s.enabled &&
      !!s.imapHost &&
      !!s.smtpHost &&
      (!s.allowedAgents?.length || s.allowedAgents.includes(agentId)),
  );
}

/** Same separators as the server's parseRecipients: comma, semicolon, newline. */
export function splitRecipients(raw: string | undefined): string[] {
  return (raw || '').split(/[,\n;]/).map(r => r.trim()).filter(Boolean);
}

/** Form-level check for an `email_triage` service. UX feedback only; null = valid. */
export function triageFormError(
  f: { agentId: string; cron: string; accountId: string; recipients: string; maxEmails: string },
  accounts: ServiceConfig[],
): string | null {
  if (!f.agentId) return i18n.t('services.agentRequired');
  if (f.cron.trim().split(/\s+/).filter(Boolean).length !== 5) {
    return i18n.t('services.cronInvalid');
  }
  if (!f.accountId) return i18n.t('services.accountRequired');
  if (!accounts.some(a => a.id === f.accountId)) {
    return i18n.t('services.accountUnavailable');
  }
  if (splitRecipients(f.recipients).length === 0) return i18n.t('services.recipientsRequired');
  const n = Number(f.maxEmails);
  if (!/^\d+$/.test(f.maxEmails.trim()) || n < 1 || n > 200) return i18n.t('services.maxEmailsInvalid');
  return null;
}
