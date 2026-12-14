/**
 * Types shared between the Node (build) side and the browser (theme) side.
 * Keep this file type-only so it is safe to import from both.
 */

export const PLUGIN_NAME = 'docusaurus-plugin-ai-agent';
/** Folder (under baseUrl) where build artifacts are written. */
export const DATA_DIR = 'ai-agent';
/** Fixed-name pointer file; everything else is content-hashed. */
export const POINTER_FILE = 'index.json';

export type AgentToolName = 'search_docs' | 'get_doc' | 'get_procedure';
/** Slash commands handled in the browser (never sent to the LLM); skills can't use these names. */
export const CLIENT_COMMANDS = {
  help: {
    description: 'List every command, note prefix and keyboard shortcut (no AI call)',
    args: [],
  },
  new: {
    description: 'Start a new chat. The current one stays in your chats.',
    args: [{ name: 'title', required: false }],
  },
  rename: { description: 'Rename this chat', args: [{ name: 'title', required: true }] },
  clear: { description: 'Clear the messages in this chat', args: [] },
  incident: {
    description: 'Declare an incident and keep its timeline (or open the active one)',
    args: [{ name: 'title', required: false }],
  },
  note: {
    description: 'Add a note to the active incident timeline',
    args: [{ name: 'text', required: true }],
  },
  escalate: {
    description:
      'Log an escalation on the active incident: /escalate vendor VMware support (also tier, team, mgmt)',
    args: [{ name: 'to', required: true }],
  },
  done: {
    description: 'Mark an incident milestone done: /done status update posted to #ops',
    args: [{ name: 'milestone', required: true }],
  },
  skip: {
    description: 'Skip an incident milestone with a reason: /skip leadership VP is on the bridge',
    args: [{ name: 'milestone', required: true }],
  },
  pin: {
    description: "Add the page you are on to the active incident's Procedures tab",
    args: [],
  },
  output: {
    description:
      'Record command output on the page you are on (incident timeline and/or work log): /output <pasted output>',
    args: [{ name: 'output', required: true }],
  },
} as const satisfies Record<string, { description: string; args: readonly SkillArg[] }>;
export type ClientCommand = keyof typeof CLIENT_COMMANDS;

export const AGENT_TOOL_NAMES: readonly AgentToolName[] = [
  'search_docs',
  'get_doc',
  'get_procedure',
] as const;

export interface DocHeading {
  id: string;
  text: string;
  level: number;
}

export interface ProcedureStep {
  title: string;
  /** Built permalink of the step page, if it could be resolved. */
  url?: string;
  /**
   * Set when `url` is a build-time copy of an included file: the permalink of the
   * original doc the `include::` line points at (plan E3).
   */
  copyOf?: string;
}

/** Where a doc's owners came from (plan E4): its own front matter, its procedure, or `docsOwner`. */
export type OwnerSource = 'doc' | 'procedure' | 'default';

/** The revision of a doc a page was built from (plan E1). All fields are optional. */
export interface DocRevision {
  /** Short hash of the last commit that touched the source file. */
  commit?: string;
  /** ISO 8601 time of the last update (from the docs plugin's `showLastUpdateTime`). */
  lastUpdatedAt?: string;
}

export interface DocPage extends DocRevision {
  id: number;
  /** Pathname including baseUrl, no trailing hash. */
  url: string;
  title: string;
  description?: string;
  /** First breadcrumb / top-level section, used for filtering. */
  section?: string;
  tags: string[];
  /** Value of the configured front matter "type" key, e.g. "procedure". */
  type?: string;
  headings: DocHeading[];
  /** Relevance multiplier from `index.boost` rules. */
  boost: number;
  /** Present when this page is a procedure. */
  steps?: ProcedureStep[];
  /** URLs of procedures this page is a step of. */
  partOf?: string[];
  /** Set on a build-time copy of an included step: the URL of the original doc (plan E3). */
  copyOf?: string;
  /** Process owners (names or emails) from front matter; steps inherit their procedure's. */
  owners?: string[];
  /** Where `owners` came from; absent when nobody is named (no `docsOwner` set). */
  ownerSource?: OwnerSource;
  /** Source file relative to the site directory, e.g. "docs/runbooks/x.md". */
  sourcePath?: string;
  /** Link to edit the source, from the docs plugin's `editUrl`. Render it only through safeHref. */
  editUrl?: string;
  /** Front matter `lastReviewed`, "YYYY-MM-DD". */
  lastReviewed?: string;
  /** Front matter `reviewCadence` as written, e.g. "90d" (valid values only). */
  reviewCadence?: string;
  /** lastReviewed + reviewCadence, "YYYY-MM-DD". */
  reviewDue?: string;
}

export interface DocChunk {
  id: number;
  pageId: number;
  /** Heading anchor id ('' for page top). */
  anchor: string;
  heading: string;
  text: string;
}

export interface IndexPointer {
  version: string;
  generatedAt: string;
  manifest: string;
  chunks: string;
  embeddings?: string;
}

export interface Manifest {
  version: string;
  pages: DocPage[];
}

export interface ChunksFile {
  version: string;
  chunks: DocChunk[];
}

export type SkillContext = 'page' | 'procedure' | 'none';

export interface SkillArg {
  name: string;
  description?: string;
  required: boolean;
}

export interface Skill {
  command: string;
  name: string;
  description: string;
  args: SkillArg[];
  context: SkillContext;
  tools: AgentToolName[];
  model?: string;
  icon?: string;
  showAsQuickAction: boolean;
  /**
   * Procedure skills only: open the next/previous step page before running,
   * so the answer is about the page the user is now looking at.
   */
  navigate?: 'next' | 'previous';
  /** Markdown instructions with {{placeholders}}. */
  instructions: string;
  source: 'builtin' | 'site';
}

export interface KeyLockedMatcher {
  statuses: number[];
  /** Regex source, matched case-insensitively against the error body. */
  messagePattern: string;
}

/** Serializable subset of options exposed to the browser via global data. */
/**
 * Global data written at build time. AI settings (`endpoint`, `chatModel`…) are
 * empty in a production build: they come from the environment file at runtime
 * (see `useAiConfig()`). In `docusaurus start` they hold the build-time options.
 */
export interface ClientConfig {
  /** Always false at build time; `useAiConfig()` turns it on from the environment file. */
  aiEnabled: boolean;
  /** The plugin's package version, for `/about` and `minPluginVersion`. */
  pluginVersion: string;
  /** Short git SHA of the site build (`unknown` without git), for `/about`. */
  gitSha: string;
  /** When the build ran (ISO 8601), for `/about`. */
  builtAt: string;
  /** Absolute path of the environment file (`ai-agent.env/v1`). */
  envFileUrl: string;
  /** Absolute path of the services file (`ai-agent.services/v1`). */
  servicesFileUrl: string;
  /** Site-wide documentation owner (`docsOwner`): the last-resort report recipient. Site config, not environment data. */
  docsOwner?: string;
  /** Route of the About page (environment status). */
  aboutRoute: string;
  /** Route of the environment tools page (`services.routePath`). */
  servicesRoute: string;
  endpoint?: string;
  chatModel?: string;
  embeddingModel?: string;
  apiKeyHelpUrl?: string;
  apiKeyUnlockUrl?: string;
  apiKeyCheckPath: string;
  onboarding: 'first-visit' | 'on-demand';
  keyLockedMatcher: KeyLockedMatcher;
  modelAllowlist?: string[];
  chatPageRoute: string;
  searchPageRoute: string;
  searchPlaceholder: string;
  searchHotkeys: boolean;
  navbarResults: number;
  searchDefaultAction: 'agent' | 'result';
  systemPromptExtra?: string;
  maxToolRounds: number;
  pageContextChars: number;
  toolResultChars: number;
  skills: Skill[];
  /** Base path for data files (baseUrl + DATA_DIR + '/'). */
  dataPath: string;
  chatHistory: ChatHistoryOptions;
  worklog: WorklogOptions & { route: string };
  incident: IncidentOptions & { route: string };
  /** "Report a problem" (plan E2). Absent when the site configures no `feedback`, or turns it off. */
  feedback?: { target: FeedbackTarget };
}

/**
 * Where a problem report goes. `mailto` sends to the doc's owner (or `to`). `url` is a template for a
 * Git issue or an ADO work item with the placeholders `{title}`, `{body}`, `{page}` and `{kind}`.
 */
export type FeedbackTarget = { kind: 'mailto'; to?: string } | { kind: 'url'; template: string };

export interface IncidentOptions {
  /** Incident mode: timeline, navbar clock, after-action report page. */
  enabled: boolean;
  /** @deprecated Ignored: incidents are never deleted automatically (plan A3). Still accepted so existing configs validate. */
  retentionDays: number;
  /** Log each docs page opened during an incident (once per page) to its timeline. */
  logPageViews: boolean;
  /** While a SEV1/SEV2 incident is open, remind to download its JSON this often (minutes). 0 turns it off. */
  exportReminderMinutes: number;
  /** Ask the agent's chat model to draft the after-action report. */
  aiDraft: boolean;
  /**
   * Incident team room personas. Entries with a built-in id (coach, sme, comms)
   * change that persona; other ids add one (name and prompt required);
   * `enabled: false` removes one.
   */
  personas: PersonaOption[];
  /**
   * Things the team owes while an incident is open (status updates, leadership
   * emails, escalation deadlines). Entries with a built-in id (status-update,
   * leadership-update, mgmt-escalation) change that rule; other ids add one
   * (label required); `enabled: false` removes one.
   */
  milestones: MilestoneRuleOption[];
}

export const BUILTIN_MILESTONE_IDS = [
  'status-update',
  'leadership-update',
  'mgmt-escalation',
] as const;

export type SeverityName = 'SEV1' | 'SEV2' | 'SEV3' | 'SEV4';
/** A duration such as '30m', '1h' or '1h30m'. */
export type DurationText = string;
/** One value for every severity, or one per severity (null: not required at that severity). */
export type PerSeverity<T> = T | Partial<Record<SeverityName, T | null>>;

export interface MilestoneRuleOption {
  id: string;
  enabled?: boolean;
  /** Shown in the navbar dropdown and the Milestones tab, e.g. "Status update". */
  label?: string;
  /** What to do, e.g. "Email VP Ops and post in #leadership". */
  description?: string;
  /** `recurring` (every N) or `once` (a deadline). Default recurring. */
  kind?: 'recurring' | 'once';
  /** Recurring period. */
  every?: PerSeverity<DurationText>;
  /** `once`: due this long after the anchor. `recurring`: first one due (default: `every`). */
  after?: PerSeverity<DurationText>;
  /** `sliding`: next one is due `every` after the last one. `fixed`: clock slots from the anchor. */
  mode?: 'sliding' | 'fixed';
  /** Key time the clock starts from. Default declared. */
  anchor?: 'declared' | 'impactStart' | 'detected';
  /** No longer required once this key time is set. Default resolved. */
  until?: 'mitigated' | 'resolved';
  /** Flag as "due soon" this long before it is due. Default 10m. */
  warnBefore?: DurationText;
  /** Timeline entries that count as done, besides "Mark done". */
  satisfiedBy?: {
    /** Timeline categories, e.g. ['comms']. */
    categories?: string[];
    /** Escalation kinds, e.g. ['management']. */
    escalationKinds?: string[];
    /**
     * Case-insensitive regular expression tested against entry text. With
     * `categories` too, a note must be in one of them and match. `null`
     * removes a built-in's match.
     */
    match?: string | null;
  };
  /** A shortcut shown with the milestone. */
  action?: { skill?: string; href?: string; label?: string };
}

export const BUILTIN_PERSONA_IDS = ['coach', 'sme', 'comms'] as const;

export interface PersonaOption {
  id: string;
  enabled?: boolean;
  /** Shown in the room, e.g. "Incident coach". */
  name?: string;
  /** Short role line under the name. */
  role?: string;
  /** One sentence telling responders what to ask them. */
  intro?: string;
  /** Instructions for the model: who they are and how they answer. */
  prompt?: string;
  /** Docs tools they may use; [] for none. */
  tools?: AgentToolName[];
  /** Suggested questions shown when their conversation is empty. */
  starters?: string[];
}

export interface WorklogOptions {
  /** Show the step tracker in the navbar and the work log page. */
  enabled: boolean;
  /** Runs untouched for this many days are deleted, except a run tied to a work item or change that changed after its last export. */
  retentionDays: number;
}

export interface ChatHistoryOptions {
  /** `local`: chats survive closing the browser. `session`: kept only for the tab. */
  storage: 'local' | 'session';
  /** Oldest chats beyond this are deleted. */
  maxChats: number;
  /** Chats untouched for this many days are deleted. */
  retentionDays: number;
}
