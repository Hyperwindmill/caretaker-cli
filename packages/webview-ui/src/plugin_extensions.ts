// What Settings → Plugins says of a plugin's extensions. Pure TypeScript.

import type { PluginExtensions, PluginRecord } from 'caretaker-types';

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
      return 'a scene behind the chat';
    case 'ui.view':
      return `the page "${page.label}" in the menu`;
    default:
      return page.point;
  }
}

function permissionText(permission: string, tools: PluginExtensions['tools']): string {
  const [, access, path] = /^(read|write):(.+)$/.exec(permission) ?? [];
  if (access === 'read') return `Read ${path} and what is in it`;
  if (access === 'write') return `Read, change and delete ${path} and what is in it`;
  switch (permission) {
    case 'session:state':
      return 'See whether the session is idle, working, waiting for you or in error';
    case 'session:instructions':
      return 'Add instructions for the agent to each of your messages';
    case 'agent:tool':
      return `Give agents these tools: ${tools.map((t) => t.id).join(', ')}`;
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
    adds: [...new Set([...pages.map(pointText), ...selects.map((s) => `the menu "${s.label}" above the message box`)])],
    can: permissions
      .filter((p) => !(p.startsWith('read:') && permissions.includes(p.replace('read:', 'write:'))))
      .map((p) => permissionText(p, tools)),
    permissions,
    notes: [
      ...(blocked ? [`Its extensions cannot load. ${blocked}`] : []),
      ...(canToggle && approvedPermissions && !isApproved
        ? ['An update asks for more than you approved. Turn it on again to allow it.']
        : []),
      ...warnings,
    ],
  };
}
