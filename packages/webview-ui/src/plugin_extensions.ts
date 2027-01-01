// What Settings → Plugins says of a plugin's extensions. Pure TypeScript.

import type { PluginExtensions, PluginRecord } from 'caretaker-types';
import i18n from './i18n/index.js';

export interface ExtensionsView {
  canToggle: boolean;
  isOn: boolean;
  adds: string[];
  /** What the user approves, in words, and the permissions themselves. */
  can: string[];
  permissions: string[];
  notes: string[];
}

function pointText(page: PluginExtensions['pages'][number]): string {
  switch (page.point) {
    case 'ui.backdrop':
      return i18n.t('plugins.ext.backdrop');
    case 'ui.view':
      return i18n.t('plugins.ext.view', { label: page.label });
    case 'ui.panel':
      return i18n.t('plugins.ext.panel', { label: page.label });
    default:
      return page.point;
  }
}

function permissionText(permission: string, tools: PluginExtensions['tools']): string {
  const [, access, path] = /^(read|write):(.+)$/.exec(permission) ?? [];
  if (access === 'read') return i18n.t('plugins.ext.read', { path });
  if (access === 'write') return i18n.t('plugins.ext.write', { path });
  switch (permission) {
    case 'session:state':
      return i18n.t('plugins.ext.state');
    case 'session:instructions':
      return i18n.t('plugins.ext.instructions');
    case 'agent:tool':
      return i18n.t('plugins.ext.tools', { tools: tools.map((tool) => tool.id).join(', ') });
    default:
      return permission;
  }
}

export function extensionsView(plugin: PluginRecord): ExtensionsView | null {
  const { extensions, approvedPermissions } = plugin;
  if (!extensions) return null;
  // Missing in a record written by an earlier version, until the next sync.
  const { pages, selects = [], tools = [], permissions = [], warnings, blocked } = extensions;
  const isApproved = !!approvedPermissions && permissions.every((p) => approvedPermissions.includes(p));
  const canToggle = !blocked && pages.length > 0;
  return {
    canToggle,
    isOn: canToggle && isApproved,
    adds: [...new Set([...pages.map(pointText), ...selects.map((s) => i18n.t('plugins.ext.composer', { label: s.label }))])],
    can: permissions
      .filter((p) => !(p.startsWith('read:') && permissions.includes(p.replace('read:', 'write:'))))
      .map((p) => permissionText(p, tools)),
    permissions,
    notes: [
      ...(blocked ? [i18n.t('plugins.ext.blocked', { reason: blocked })] : []),
      ...(canToggle && approvedPermissions && !isApproved
        ? [i18n.t('plugins.ext.askAgain')]
        : []),
      ...warnings,
    ],
  };
}
