import { Joi } from '@docusaurus/utils-validation';
import type { OptionValidationContext } from '@docusaurus/types';
import type {
  ChatHistoryOptions,
  FeedbackTarget,
  IncidentOptions,
  KeyLockedMatcher,
  WorklogOptions,
} from './shared/types.js';
import { AGENT_TOOL_NAMES, BUILTIN_MILESTONE_IDS, BUILTIN_PERSONA_IDS } from './shared/types.js';
import { DEFAULT_ENV_FILE } from './shared/envFile.js';
import { DEFAULT_SERVICES_FILE } from './shared/servicesFile.js';

export interface BoostRule {
  frontMatterKey: string;
  value: string | number | boolean;
  factor: number;
}

export interface PluginOptions {
  id?: string;
  /**
   * Where the environment file (`ai-agent.env/v1`) is fetched from at runtime:
   * relative to baseUrl, or an absolute path on the same server. It sets the LLM
   * endpoint and everything else that differs per environment (plan D6).
   */
  envFile: string;
  /**
   * Where the services file (`ai-agent.services/v1`, the environment's vCenters, service
   * manager and other tools) is fetched from at runtime: relative to baseUrl, or an
   * absolute path on the same server. Works with AI on or off.
   */
  servicesFile: string;
  /**
   * Who owns docs that name no owner: an email or alias (or several, comma separated).
   * An owner resolves from the doc's front matter, then its procedure, then this. Improvement
   * notes are emailed to it, so set it. A missing owner is reported in the build, never an error.
   */
  docsOwner?: string;
  /**
   * "Report a problem" on docs pages and "This answer was wrong" on agent replies (plan E2).
   * Off unless this option is set. The target is the same for every environment: a site that
   * wants a per-environment tracker should not use this to switch it.
   *
   * - `{ kind: 'mailto' }` (default): to the doc's owner (front matter, procedure, `docsOwner`),
   *   or to `to` when set. With no address the reader gets "Copy report".
   * - `{ kind: 'url', template }`: an http(s) URL with `{title}`, `{body}`, `{page}` and `{kind}`,
   *   each URL-encoded. GitHub: `https://github.com/org/repo/issues/new?title={title}&body={body}`.
   *   Azure DevOps: `https://dev.azure.com/org/project/_workitems/create/Bug?[System.Title]={title}&[System.Description]={body}`.
   */
  feedback?: { enabled?: boolean; target?: FeedbackTarget };
  /** Route of the About page: environment status and why AI is off. */
  aboutRoute: string;
  /**
   * OpenAI-compatible base URL, e.g. https://llm.example.com/v1. **`docusaurus start` only:**
   * the dev server serves an environment file made from this and the other AI options.
   * Production builds ignore it and read `envFile` at runtime.
   */
  endpoint?: string;
  /** Default chat model id. */
  chatModel?: string;
  /** Embedding model id (Phase 2, optional). */
  embeddingModel?: string;
  /** Site page explaining how to obtain an API key. */
  apiKeyHelpUrl?: string;
  /** Where users go to unlock a locked key on the API proxy. */
  apiKeyUnlockUrl?: string;
  /**
   * Authenticated GET path (relative to `endpoint`) used to check a key in the
   * onboarding dialog. Default `/models`; use e.g. `/key` for gateways whose
   * model list is public (OpenRouter).
   */
  apiKeyCheckPath: string;
  onboarding: 'first-visit' | 'on-demand';
  keyLockedMatcher: KeyLockedMatcher;
  /** If set, only these models are offered in the chat page model picker. */
  modelAllowlist?: string[];
  chatPageRoute: string;
  systemPromptExtra?: string;
  maxToolRounds: number;
  /** Max characters of the current page sent as context. */
  pageContextChars: number;
  /** Max characters returned by a single tool call. */
  toolResultChars: number;
  /** Where saved chats live and how long they are kept. */
  chatHistory: ChatHistoryOptions;
  /** Procedure step tracking: navbar checklist + a page of what you did, with times. */
  worklog: WorklogOptions & { route: string };
  /** Incident mode: outage timeline + after-action report. */
  incident: IncidentOptions & { route: string };
  /** The environment tools page (`servicesFile` lists them). */
  services: { routePath: string };
  index: {
    /** Route prefixes to include (relative to baseUrl). Empty = everything. */
    includeRoutes: string[];
    // Route prefixes to exclude (relative to baseUrl). A "**/segment" entry matches that path segment at any depth.
    excludeRoutes: string[];
    /** CSS selector for the main content of a built page. */
    contentSelector: string;
    /** Target maximum characters per chunk. */
    chunkChars: number;
    boost: BoostRule[];
  };
  procedure: {
    frontMatterKey: string;
    value: string;
    /** Regex source with two groups: (1) title, (2) relative path. */
    includePattern: string;
    /**
     * Front matter key naming who owns a procedure (a name, an email, or a
     * list), so improvement notes can be emailed to them. Steps without one
     * inherit their procedure's owners.
     */
    ownerKey: string;
  };
  search: {
    placeholder: string;
    pageRoute: string;
    hotkeys: boolean;
    /** Max results shown in the navbar dropdown. */
    navbarResults: number;
    /** What Enter does in the navbar search: ask the agent (when a key is set) or open the top result. */
    defaultAction: 'agent' | 'result';
  };
  skills: {
    dir: string;
    disableBuiltins: boolean | string[];
  };
  embeddings: {
    enabled: boolean;
    model?: string;
    /** Env var holding the build-time embedding API key. */
    buildKeyEnv: string;
  };
}

export type Options = Partial<
  Omit<
    PluginOptions,
    | 'index'
    | 'procedure'
    | 'search'
    | 'skills'
    | 'embeddings'
    | 'chatHistory'
    | 'worklog'
    | 'incident'
    | 'services'
  >
> & {
  index?: Partial<PluginOptions['index']>;
  procedure?: Partial<PluginOptions['procedure']>;
  search?: Partial<PluginOptions['search']>;
  skills?: Partial<PluginOptions['skills']>;
  embeddings?: Partial<PluginOptions['embeddings']>;
  chatHistory?: Partial<PluginOptions['chatHistory']>;
  worklog?: Partial<PluginOptions['worklog']>;
  incident?: Partial<PluginOptions['incident']>;
  services?: Partial<PluginOptions['services']>;
};

export const DEFAULT_OPTIONS: Omit<PluginOptions, 'id'> = {
  envFile: DEFAULT_ENV_FILE,
  servicesFile: DEFAULT_SERVICES_FILE,
  aboutRoute: '/about',
  apiKeyCheckPath: '/models',
  onboarding: 'on-demand',
  keyLockedMatcher: { statuses: [401, 403, 423], messagePattern: 'lock' },
  chatPageRoute: '/chat',
  maxToolRounds: 6,
  pageContextChars: 6000,
  toolResultChars: 8000,
  index: {
    includeRoutes: [],
    excludeRoutes: [
      '/search',
      '/chat',
      '/worklog',
      '/incident',
      '/about',
      '/services',
      '**/tags',
      '/blog/archive',
      '/blog/page',
    ],
    contentSelector: 'article',
    chunkChars: 1500,
    boost: [{ frontMatterKey: 'type', value: 'procedure', factor: 1.25 }],
  },
  procedure: {
    frontMatterKey: 'type',
    value: 'procedure',
    includePattern: String.raw`^\s*include::\[([^\]]*)\]\(([^)\s]+)\)\s*$`,
    ownerKey: 'owner',
  },
  search: {
    placeholder: 'Search docs or ask the agent…',
    pageRoute: '/search',
    hotkeys: true,
    navbarResults: 8,
    defaultAction: 'agent',
  },
  skills: { dir: 'ai-skills', disableBuiltins: false },
  chatHistory: { storage: 'local', maxChats: 20, retentionDays: 14 },
  worklog: { enabled: true, route: '/worklog', retentionDays: 60 },
  services: { routePath: '/services' },
  incident: {
    enabled: true,
    route: '/incident',
    retentionDays: 365,
    logPageViews: true,
    exportReminderMinutes: 30,
    aiDraft: true,
    personas: [],
    milestones: [],
  },
  embeddings: { enabled: false, buildKeyEnv: 'AI_AGENT_EMBEDDINGS_KEY' },
};

const route = Joi.string().pattern(/^\//, 'leading slash');
const routePattern = Joi.string().pattern(/^(\/|\*\*\/)/, 'route prefix or **/segment');

/** '30m', '1h', '1h30m': at least one minute. */
const duration = Joi.string()
  .pattern(/^(?=\d)(\d+h)?(\d+m)?$/, 'duration like 30m, 1h or 1h30m')
  // '00m', '0h00m'… parse to 0, which would silently turn the milestone off.
  .custom((v: string, h) => (/[1-9]/.test(v) ? v : h.error('any.invalid')), 'non-zero duration');
const perSeverity = Joi.alternatives(
  duration,
  Joi.object({
    SEV1: duration.allow(null),
    SEV2: duration.allow(null),
    SEV3: duration.allow(null),
    SEV4: duration.allow(null),
  }),
);

const schema = Joi.object<PluginOptions>({
  id: Joi.string(),
  // Same server only: the file decides where API keys are sent.
  envFile: Joi.string()
    .pattern(
      /^(?![a-z][a-z0-9+.-]*:)(?![/\\]{2})[^?#\s]+\.json$/i,
      'same-server path to a .json file',
    )
    .default(DEFAULT_OPTIONS.envFile),
  servicesFile: Joi.string()
    .pattern(
      /^(?![a-z][a-z0-9+.-]*:)(?![/\\]{2})[^?#\s]+\.json$/i,
      'same-server path to a .json file',
    )
    .default(DEFAULT_OPTIONS.servicesFile),
  aboutRoute: route.default(DEFAULT_OPTIONS.aboutRoute),
  endpoint: Joi.string().uri({ scheme: ['http', 'https'] }),
  chatModel: Joi.string().when('endpoint', { is: Joi.exist(), then: Joi.required() }),
  embeddingModel: Joi.string(),
  apiKeyHelpUrl: Joi.string(),
  docsOwner: Joi.string().trim().allow(''),
  feedback: Joi.object({
    enabled: Joi.boolean().default(true),
    target: Joi.alternatives()
      .try(
        Joi.object({
          kind: Joi.valid('mailto').required(),
          to: Joi.string()
            .trim()
            .pattern(/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/, 'one email address'),
        }),
        Joi.object({
          kind: Joi.valid('url').required(),
          template: Joi.string()
            .trim()
            .pattern(/^https?:\/\/[^\s/?#]+\S*$/i, 'an http(s) URL template')
            .required(),
        }),
      )
      .default({ kind: 'mailto' }),
  }),
  apiKeyUnlockUrl: Joi.string(),
  apiKeyCheckPath: Joi.string()
    .pattern(/^\/[^\s?#]*$/)
    .default(DEFAULT_OPTIONS.apiKeyCheckPath),
  onboarding: Joi.string().valid('first-visit', 'on-demand').default(DEFAULT_OPTIONS.onboarding),
  keyLockedMatcher: Joi.object({
    statuses: Joi.array().items(Joi.number().integer().min(400).max(599)),
    messagePattern: Joi.string(),
  }).default(DEFAULT_OPTIONS.keyLockedMatcher),
  modelAllowlist: Joi.array().items(Joi.string()),
  chatPageRoute: route.default(DEFAULT_OPTIONS.chatPageRoute),
  systemPromptExtra: Joi.string().allow(''),
  maxToolRounds: Joi.number().integer().min(0).max(20).default(DEFAULT_OPTIONS.maxToolRounds),
  pageContextChars: Joi.number().integer().min(0).default(DEFAULT_OPTIONS.pageContextChars),
  toolResultChars: Joi.number().integer().min(500).default(DEFAULT_OPTIONS.toolResultChars),
  index: Joi.object({
    includeRoutes: Joi.array().items(routePattern).default(DEFAULT_OPTIONS.index.includeRoutes),
    excludeRoutes: Joi.array().items(routePattern).default(DEFAULT_OPTIONS.index.excludeRoutes),
    contentSelector: Joi.string().default(DEFAULT_OPTIONS.index.contentSelector),
    chunkChars: Joi.number().integer().min(200).default(DEFAULT_OPTIONS.index.chunkChars),
    boost: Joi.array()
      .items(
        Joi.object({
          frontMatterKey: Joi.string().required(),
          value: Joi.alternatives(Joi.string(), Joi.number(), Joi.boolean()).required(),
          factor: Joi.number().positive().required(),
        }),
      )
      .default(DEFAULT_OPTIONS.index.boost),
  }).default(),
  procedure: Joi.object({
    frontMatterKey: Joi.string().default(DEFAULT_OPTIONS.procedure.frontMatterKey),
    value: Joi.string().default(DEFAULT_OPTIONS.procedure.value),
    includePattern: Joi.string().default(DEFAULT_OPTIONS.procedure.includePattern),
    ownerKey: Joi.string().default(DEFAULT_OPTIONS.procedure.ownerKey),
  }).default(),
  search: Joi.object({
    placeholder: Joi.string().default(DEFAULT_OPTIONS.search.placeholder),
    pageRoute: route.default(DEFAULT_OPTIONS.search.pageRoute),
    hotkeys: Joi.boolean().default(DEFAULT_OPTIONS.search.hotkeys),
    navbarResults: Joi.number()
      .integer()
      .min(1)
      .max(50)
      .default(DEFAULT_OPTIONS.search.navbarResults),
    defaultAction: Joi.string()
      .valid('agent', 'result')
      .default(DEFAULT_OPTIONS.search.defaultAction),
  }).default(),
  skills: Joi.object({
    dir: Joi.string().default(DEFAULT_OPTIONS.skills.dir),
    disableBuiltins: Joi.alternatives(Joi.boolean(), Joi.array().items(Joi.string())).default(
      DEFAULT_OPTIONS.skills.disableBuiltins,
    ),
  }).default(),
  chatHistory: Joi.object({
    storage: Joi.string().valid('local', 'session').default(DEFAULT_OPTIONS.chatHistory.storage),
    maxChats: Joi.number().integer().min(1).max(200).default(DEFAULT_OPTIONS.chatHistory.maxChats),
    retentionDays: Joi.number()
      .integer()
      .min(1)
      .max(365)
      .default(DEFAULT_OPTIONS.chatHistory.retentionDays),
  }).default(),
  services: Joi.object({
    routePath: route.default(DEFAULT_OPTIONS.services.routePath),
  }).default(),
  worklog: Joi.object({
    enabled: Joi.boolean().default(DEFAULT_OPTIONS.worklog.enabled),
    route: route.default(DEFAULT_OPTIONS.worklog.route),
    retentionDays: Joi.number()
      .integer()
      .min(1)
      .max(730)
      .default(DEFAULT_OPTIONS.worklog.retentionDays),
  }).default(),
  incident: Joi.object({
    enabled: Joi.boolean().default(DEFAULT_OPTIONS.incident.enabled),
    route: route.default(DEFAULT_OPTIONS.incident.route),
    retentionDays: Joi.number()
      .integer()
      .min(30)
      .max(3650)
      .default(DEFAULT_OPTIONS.incident.retentionDays),
    logPageViews: Joi.boolean().default(DEFAULT_OPTIONS.incident.logPageViews),
    exportReminderMinutes: Joi.number()
      .integer()
      .min(0)
      .max(480)
      .default(DEFAULT_OPTIONS.incident.exportReminderMinutes),
    aiDraft: Joi.boolean().default(DEFAULT_OPTIONS.incident.aiDraft),
    personas: Joi.array()
      .items(
        Joi.object({
          id: Joi.string()
            .pattern(/^[a-z0-9-]+$/, 'lowercase id')
            .max(40)
            .required(),
          enabled: Joi.boolean(),
          name: Joi.string()
            .max(60)
            .when('id', { not: Joi.valid(...BUILTIN_PERSONA_IDS), then: Joi.required() }),
          role: Joi.string().max(80),
          intro: Joi.string().max(300),
          prompt: Joi.string()
            .max(8000)
            .when('id', { not: Joi.valid(...BUILTIN_PERSONA_IDS), then: Joi.required() }),
          tools: Joi.array()
            .items(Joi.valid(...AGENT_TOOL_NAMES))
            .unique(),
          starters: Joi.array().items(Joi.string().max(200)).max(6),
        }),
      )
      .unique('id')
      .max(8)
      .default(DEFAULT_OPTIONS.incident.personas),
    milestones: Joi.array()
      .items(
        Joi.object({
          id: Joi.string()
            .pattern(/^[a-z0-9-]+$/, 'lowercase id')
            .max(40)
            .required(),
          enabled: Joi.boolean(),
          label: Joi.string()
            .max(60)
            .when('id', { not: Joi.valid(...BUILTIN_MILESTONE_IDS), then: Joi.required() }),
          description: Joi.string().max(300),
          kind: Joi.valid('recurring', 'once'),
          every: perSeverity,
          after: perSeverity,
          mode: Joi.valid('sliding', 'fixed'),
          anchor: Joi.valid('declared', 'impactStart', 'detected'),
          until: Joi.valid('mitigated', 'resolved'),
          warnBefore: duration,
          satisfiedBy: Joi.object({
            categories: Joi.array()
              .items(
                Joi.valid(
                  'detection',
                  'triage',
                  'mitigation',
                  'escalation',
                  'comms',
                  'resolution',
                  'note',
                ),
              )
              .unique(),
            escalationKinds: Joi.array()
              .items(Joi.valid('vendor', 'tier', 'team', 'management', 'other'))
              .unique(),
            match: Joi.string().max(200).allow(null),
          }),
          action: Joi.object({
            skill: Joi.string().pattern(/^[a-z0-9-]+$/, 'skill name'),
            href: Joi.string().max(500),
            label: Joi.string().max(40),
          }).or('skill', 'href'),
        }),
      )
      .unique('id')
      .max(12)
      .default(DEFAULT_OPTIONS.incident.milestones),
  }).default(),
  embeddings: Joi.object({
    enabled: Joi.boolean().default(false),
    model: Joi.string(),
    buildKeyEnv: Joi.string().default(DEFAULT_OPTIONS.embeddings.buildKeyEnv),
  }).default(),
});

export function validateOptions({
  validate,
  options,
}: OptionValidationContext<Options | undefined, PluginOptions>): PluginOptions {
  const validated = validate(schema, options ?? {});
  try {
    new RegExp(validated.procedure.includePattern, 'm');
    new RegExp(validated.keyLockedMatcher.messagePattern, 'i');
    for (const m of validated.incident.milestones) {
      if (m.satisfiedBy?.match) new RegExp(m.satisfiedBy.match, 'i');
    }
  } catch (err) {
    throw new Error(`[docusaurus-plugin-ai-agent] invalid regex option: ${String(err)}`, {
      cause: err,
    });
  }
  return validated;
}
