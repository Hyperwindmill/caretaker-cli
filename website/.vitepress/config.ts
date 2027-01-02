import { defineConfig } from 'vitepress';

const guide = (section: string, page: string) => `/guide/${section}/${page}`;

export default defineConfig({
  base: '/caretaker-cli/',
  title: 'caretaker',
  description:
    'AI agents that plan a task, work on it in its own git branch and have it reviewed before calling it done, with the models you choose. Web, desktop, terminal and VSCode. Open source, bring your own keys.',
  head: [['link', { rel: 'icon', href: '/caretaker-cli/favicon.png' }]],
  lastUpdated: true,
  // The workspace pins esbuild ^0.28 (security override in pnpm-workspace.yaml).
  // Vite's default target (chrome87/es2020…) asks esbuild 0.28 to lower
  // destructuring, which it refuses. A modern target avoids the lowering and
  // keeps the pin. Dev needs the same for esbuild transforms and dep pre-bundling.
  vite: {
    build: { target: 'es2022' },
    esbuild: { target: 'es2022' },
    optimizeDeps: { esbuildOptions: { target: 'es2022' } },
  },
  sitemap: { hostname: 'https://hyperwindmill.github.io/caretaker-cli/' },
  themeConfig: {
    logo: '/logo.png',
    search: { provider: 'local' },
    nav: [
      { text: 'Guide', link: guide('introduction', 'getting-started') },
      { text: 'Reference', link: guide('reference', 'built-in-tools') },
      { text: 'npm', link: 'https://www.npmjs.com/package/@hyperwindmill/caretaker-cli' },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/Hyperwindmill/caretaker-cli' }],
    sidebar: [
      {
        text: 'Introduction',
        items: [
          { text: 'Getting started', link: guide('introduction', 'getting-started') },
          { text: 'Surfaces', link: guide('introduction', 'surfaces') },
          { text: 'Core concepts', link: guide('introduction', 'core-concepts') },
          { text: 'Conversations', link: guide('introduction', 'conversations') },
          { text: 'On your phone', link: guide('introduction', 'phone') },
          { text: 'Canvas', link: guide('introduction', 'canvas') },
          { text: 'Terminal', link: guide('introduction', 'terminal') },
          { text: 'Code', link: guide('introduction', 'code') },
          { text: 'Supervisor', link: guide('introduction', 'supervisor') },
          { text: 'Memory', link: guide('introduction', 'memory') },
        ],
      },
      {
        text: 'Providers',
        items: [
          { text: 'OpenAI-compatible (BYOK)', link: guide('providers', 'openai-compatible') },
          { text: 'OpenAI and Grok', link: guide('providers', 'openai-responses') },
          { text: 'Anthropic API', link: guide('providers', 'anthropic') },
          { text: 'ACP agents', link: guide('providers', 'acp') },
          { text: 'Claude Code (deprecated)', link: guide('providers', 'claude-code') },
        ],
      },
      {
        text: 'Extending',
        items: [
          { text: 'Plugins, skills & commands', link: guide('extending', 'plugins') },
          { text: 'Extensions', link: guide('extending', 'extensions') },
          { text: 'MCP servers', link: guide('extending', 'mcp') },
          { text: 'Sub-agents', link: guide('extending', 'sub-agents') },
        ],
      },
      {
        text: 'Autonomous work',
        items: [
          { text: 'Projects & tasks', link: guide('autonomous', 'projects-and-tasks') },
          { text: 'Coordinate from a chat', link: guide('autonomous', 'coordinating') },
          { text: 'Docker isolation', link: guide('autonomous', 'docker') },
          { text: 'Shared project file', link: guide('autonomous', 'project-file') },
          { text: 'Services & scheduler', link: guide('autonomous', 'services') },
          { text: 'Email', link: guide('autonomous', 'email') },
          { text: 'Email triage', link: guide('autonomous', 'email-triage') },
          { text: 'Telegram', link: guide('autonomous', 'telegram') },
        ],
      },
      {
        text: 'Voice & desktop',
        items: [
          { text: 'Voice mode', link: guide('voice-desktop', 'voice') },
          { text: 'Desktop assistant', link: guide('voice-desktop', 'desktop-assistant') },
        ],
      },
      {
        text: 'Integrations',
        items: [
          { text: 'REST API & tokens', link: guide('integrations', 'api') },
          { text: 'Remote orchestration', link: guide('integrations', 'orchestration') },
          { text: 'Orchestration protocol', link: guide('integrations', 'orchestration-protocol') },
          { text: 'Use from Zed', link: guide('integrations', 'zed') },
          { text: 'Use from JetBrains IDEs', link: guide('integrations', 'jetbrains') },
          { text: 'Use from Claude Code', link: guide('integrations', 'claude-code-mcp') },
          { text: 'Task board for Claude desktop', link: guide('integrations', 'tasks-board') },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Built-in tools', link: guide('reference', 'built-in-tools') },
          { text: 'CLI commands', link: guide('reference', 'cli') },
          { text: 'Files under ~/.caretaker', link: guide('reference', 'files') },
        ],
      },
    ],
    editLink: {
      pattern: 'https://github.com/Hyperwindmill/caretaker-cli/edit/main/website/:path',
    },
    footer: {
      message:
        'Released under the MIT license.<br>' +
        'Caretaker is an independent project, not affiliated with, endorsed or sponsored by Anthropic or any other company named on this site. ' +
        'Claude and Claude Code are trademarks of Anthropic, PBC; all other product names and brands are the property of their respective owners.',
    },
  },
});
