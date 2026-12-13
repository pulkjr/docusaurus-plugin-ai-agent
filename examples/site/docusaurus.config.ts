import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import type { Options as AiAgentOptions } from 'docusaurus-plugin-ai-agent';

// The LLM endpoint is fixed at build time. Users supply their own API key in the browser.
// Defaults target the local mock (npm run mock-llm). For a real LLM, see .env.example
// and `npm run start:live`.
const endpoint = process.env.AI_AGENT_ENDPOINT ?? 'http://localhost:4010/v1';
const modelAllowlist = process.env.AI_AGENT_MODEL_ALLOWLIST?.split(',')
  .map((m) => m.trim())
  .filter(Boolean);

const config: Config = {
  title: 'Ops Docs (example)',
  tagline: 'Runbooks and procedures for server administrators',
  url: 'https://example.com',
  baseUrl: '/',
  onBrokenLinks: 'throw',
  markdown: { hooks: { onBrokenMarkdownLinks: 'warn' } },
  i18n: { defaultLocale: 'en', locales: ['en'] },

  presets: [
    [
      'classic',
      {
        docs: { sidebarPath: './sidebars.ts', routeBasePath: '/docs' },
        blog: false,
        theme: { customCss: './src/css/custom.css' },
      } satisfies Preset.Options,
    ],
  ],

  plugins: [
    [
      'docusaurus-plugin-ai-agent',
      {
        endpoint,
        chatModel: process.env.AI_AGENT_MODEL ?? 'mock-gpt',
        apiKeyHelpUrl: '/docs/ai-agent/api-key',
        apiKeyUnlockUrl: process.env.AI_AGENT_UNLOCK_URL ?? 'https://llm-proxy.example.com/unlock',
        modelAllowlist: modelAllowlist?.length ? modelAllowlist : undefined,
        apiKeyCheckPath: process.env.AI_AGENT_KEY_CHECK_PATH || undefined,
        index: {
          // Docs about the assistant itself shouldn't outrank runbooks in answers.
          boost: [
            { frontMatterKey: 'type', value: 'procedure', factor: 1.25 },
            { frontMatterKey: 'audience', value: 'meta', factor: 0.4 },
          ],
        },
        systemPromptExtra: 'Escalate Sev1 incidents to the on-call infrastructure lead.',
      } satisfies AiAgentOptions,
    ],
  ],

  themeConfig: {
    navbar: {
      title: 'Ops Docs',
      items: [
        { type: 'docSidebar', sidebarId: 'docs', position: 'left', label: 'Docs' },
        // Borderless search that fills the remaining navbar space.
        { type: 'search', position: 'left' },
        // Agent icon + dropdown chat.
        { to: '/incident', label: 'Incidents', position: 'right' },
        { type: 'custom-aiAgent', position: 'right' },
      ],
    },
    colorMode: { respectPrefersColorScheme: true },
  } satisfies Preset.ThemeConfig,
};

export default config;
