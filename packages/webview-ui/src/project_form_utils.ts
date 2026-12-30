import type { ProjectFileSettings } from 'caretaker-types';
import i18n from './i18n/index.js';

/**
 * Form-level check for a project's repository URL. This is UX feedback only —
 * the server re-validates with the same rules in `lib/repo_url.ts`, which is
 * the authority (this one lives in a payload the client fully controls).
 *
 * Empty or an acceptable https URL → null; anything else → the message to show.
 */
export function validateRepositoryUrl(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  if (u.startsWith('git@') || u.startsWith('ssh://')) {
    return i18n.t('projects.repoUrlError.ssh');
  }
  if (!u.startsWith('https://')) return i18n.t('projects.repoUrlError.https');

  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return i18n.t('projects.repoUrlError.invalid');
  }
  if (!parsed.hostname) return i18n.t('projects.repoUrlError.invalid');
  if (parsed.username || parsed.password) {
    return i18n.t('projects.repoUrlError.credentials');
  }
  return null;
}

/** The project-form fields `.caretaker/project.json` carries, in the form's own text shapes. */
export type ProjectFileFormFields = {
  bootstrapText: string;
  teardownText: string;
  dockerImage: string;
  maxRunSecondsText: string;
  planningEnabled: boolean | null;
  reviewEnabled: boolean | null;
  sddEnabled: boolean | null;
};

/** Import: a key absent from the file is unset in the form (the file is the truth for these fields). */
export function projectFileToForm(s: ProjectFileSettings): ProjectFileFormFields {
  return {
    bootstrapText: (s.bootstrapCommands || []).join('\n'),
    teardownText: (s.teardownCommands || []).join('\n'),
    dockerImage: s.dockerImage || '',
    maxRunSecondsText: s.maxRunSeconds ? String(s.maxRunSeconds) : '',
    planningEnabled: s.planningEnabled ?? null,
    reviewEnabled: s.reviewEnabled ?? null,
    sddEnabled: s.sddEnabled ?? null,
  };
}

const lines = (text: string) =>
  text
    .split('\n')
    .map((c) => c.trim())
    .filter(Boolean);

/** Export: same parsing the form's save applies; unset fields omitted. The server re-validates. */
export function formToProjectFile(f: ProjectFileFormFields): ProjectFileSettings {
  const out: ProjectFileSettings = {};
  const bootstrap = lines(f.bootstrapText);
  if (bootstrap.length) out.bootstrapCommands = bootstrap;
  const teardown = lines(f.teardownText);
  if (teardown.length) out.teardownCommands = teardown;
  if (f.dockerImage.trim()) out.dockerImage = f.dockerImage.trim();
  const maxRun = parseInt(f.maxRunSecondsText.trim(), 10);
  if (Number.isFinite(maxRun) && maxRun > 0) out.maxRunSeconds = maxRun;
  if (f.planningEnabled !== null) out.planningEnabled = f.planningEnabled;
  if (f.reviewEnabled !== null) out.reviewEnabled = f.reviewEnabled;
  if (f.sddEnabled !== null) out.sddEnabled = f.sddEnabled;
  return out;
}
