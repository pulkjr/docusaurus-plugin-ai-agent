import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import type { Options as AiAgentOptions } from 'docusaurus-plugin-ai-agent';

// One build serves every environment (plan D6): a production build carries no endpoint.
// Each server provides <baseUrl>_env/ai-agent.env.json instead (e2e uses e2e/env/).
// These options are for `docusaurus start` only: the dev server turns them into an env
// file. They default to the local mock (npm run mock-llm); for a real LLM see
// .env.example and `npm run start:live`. Plugin options end up in the site bundle, so
// none are set in a production build.
const isDev = process.env.NODE_ENV === 'development';
const modelAllowlist = process.env.AI_AGENT_MODEL_ALLOWLIST?.split(',')
  .map((m) => m.trim())
  .filter(Boolean);
const devAi: AiAgentOptions = isDev
  ? {
      endpoint: process.env.AI_AGENT_ENDPOINT ?? 'http://localhost:4010/v1',
      chatModel: process.env.AI_AGENT_MODEL ?? 'mock-gpt',
      apiKeyUnlockUrl: process.env.AI_AGENT_UNLOCK_URL,
      modelAllowlist: modelAllowlist?.length ? modelAllowlist : undefined,
      apiKeyCheckPath: process.env.AI_AGENT_KEY_CHECK_PATH || undefined,
    }
  : {};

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
        docs: {
          sidebarPath: './sidebars.ts',
          routeBasePath: '/docs',
          showLastUpdateTime: true,
          editUrl: 'https://github.com/pulkjr/docusaurus-plugin-ai-agent/edit/main/examples/site/',
        },
        blog: false,
        theme: { customCss: './src/css/custom.css' },
      } satisfies Preset.Options,
    ],
  ],

  plugins: [
    [
      'docusaurus-plugin-ai-agent',
      {
        ...devAi,
        docsOwner: 'docs-team@example.com',
        // Report a problem (plan E2): to the doc's owner. A `url` target (Git issue, ADO work item) is shown in the README.
        feedback: { target: { kind: 'mailto' } },
        apiKeyHelpUrl: '/docs/ai-agent/api-key',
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
