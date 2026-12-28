// What Settings → Plugins says of a plugin's extensions. Pure TypeScript.

import type { PluginRecord } from 'caretaker-types';

const POINTS: Record<string, string> = { 'ui.backdrop': 'a scene behind the chat' };
const PERMISSIONS: Record<string, string> = {
  'session:state': 'whether the session is idle, working, waiting for you or in error',
};

export interface ExtensionsView {
  canToggle: boolean;
  isOn: boolean;
  adds: string[];
  sees: string[];
  permissions: string[];
  notes: string[];
}

export function extensionsView(plugin: PluginRecord): ExtensionsView | null {
  const { extensions, approvedPermissions } = plugin;
  if (!extensions) return null;
  const unique = (list: string[]) => [...new Set(list)];
  const permissions = unique(extensions.pages.flatMap((p) => p.permissions));
  const isApproved = !!approvedPermissions && permissions.every((p) => approvedPermissions.includes(p));
  const canToggle = !extensions.blocked && extensions.pages.length > 0;
  return {
    canToggle,
    isOn: canToggle && isApproved,
    adds: unique(extensions.pages.map((p) => POINTS[p.point] ?? p.point)),
    sees: permissions.map((p) => PERMISSIONS[p] ?? p),
    permissions,
    notes: [
      ...(extensions.blocked ? [`Its extensions cannot load. ${extensions.blocked}`] : []),
      ...(canToggle && approvedPermissions && !isApproved
        ? ['An update asks for more than you approved. Turn it on again to allow it.']
        : []),
      ...extensions.warnings,
    ],
  };
}
