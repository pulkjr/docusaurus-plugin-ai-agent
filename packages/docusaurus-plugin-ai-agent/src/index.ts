import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LoadContext, Plugin } from '@docusaurus/types';
import type { PluginOptions } from './options.js';
import { loadSkills, SkillValidationError } from './node/skills.js';
import { resolveProcedures, type DocMeta } from './node/procedure.js';
import {
  buildIndexData,
  collectFromBuild,
  collectFromSources,
  normalizeRoute,
  writeIndexFiles,
} from './node/indexer.js';
import { lastCommits, SHALLOW_NOTE } from './node/revision.js';
import { formatSummary, reviewProblems, summarizeOwnership } from './node/ownership.js';
import { buildStamp } from './node/buildStamp.js';
import { DATA_DIR, PLUGIN_NAME, type ClientConfig, type Skill } from './shared/types.js';
import { ENV_SCHEMA, type EnvFile } from './shared/envFile.js';

export { validateOptions } from './options.js';
export type { Options, PluginOptions } from './options.js';
export type { Skill, ClientConfig } from './shared/types.js';

interface Content {
  skills: Skill[];
}

function joinUrl(...parts: string[]): string {
  return ('/' + parts.join('/')).replace(/\/{2,}/g, '/');
}

/** Collect doc metadata from every content-docs plugin instance/version. */
function collectDocs(docsContents: unknown[]): DocMeta[] {
  const docs: DocMeta[] = [];
  for (const content of docsContents) {
    const versions = (content as { loadedVersions?: { docs: DocMeta[] }[] })?.loadedVersions ?? [];
    for (const v of versions) docs.push(...v.docs);
  }
  return docs;
}

/** Fill in each doc's last commit (a short hash). Quietly leaves it out when git can't say. */
async function addCommits(
  siteDir: string,
  docs: DocMeta[],
  note?: (line: string) => void,
): Promise<void> {
  const files = docs.map((d) => d.source.replace(/^@site[\\/]/, ''));
  const { commits, shallow, failed } = await lastCommits(siteDir, files);
  if (shallow) note?.(SHALLOW_NOTE);
  else if (failed) note?.(`commit not recorded: git log failed (${failed})`);
  for (const d of docs) {
    const c = commits.get(d.source.replace(/^@site[\\/]/, ''));
    if (c) d.commit = c;
  }
}

const PLUGIN_VERSION: string = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

/** The environment file's URL path, from the `envFile` option. */
export function envFileUrl(baseUrl: string, envFile: string): string {
  return envFile.startsWith('/') ? envFile : joinUrl(baseUrl, envFile);
}

/** AI options that are environment-specific: `docusaurus start` only. */
const DEV_ONLY_AI_OPTIONS = [
  'endpoint',
  'chatModel',
  'embeddingModel',
  'modelAllowlist',
  'apiKeyUnlockUrl',
] as const;

/** The environment file the dev server serves, made from the build-time AI options. */
export function devEnvFile(options: PluginOptions): EnvFile | null {
  if (!options.endpoint || !options.chatModel) return null;
  return {
    schema: ENV_SCHEMA,
    environment: { name: 'dev', label: 'Development (docusaurus start)' },
    ai: {
      enabled: true,
      endpoint: options.endpoint,
      chatModel: options.chatModel,
      embeddingModel: options.embeddingModel,
      modelAllowlist: options.modelAllowlist,
      apiKeyCheckPath: options.apiKeyCheckPath,
      apiKeyHelpUrl: options.apiKeyHelpUrl,
      apiKeyUnlockUrl: options.apiKeyUnlockUrl,
    },
  };
}

const log = {
  info: (m: string) => console.log(`[${PLUGIN_NAME}] ${m}`),
  warn: (m: string) => console.warn(`[${PLUGIN_NAME}] ${m}`),
};

export default function pluginAiAgent(
  context: LoadContext,
  options: PluginOptions,
): Plugin<Content> {
  const { siteDir, baseUrl, generatedFilesDir, siteConfig } = context;
  const skillsDir = path.resolve(siteDir, options.skills.dir);
  const isDevServer = process.env.NODE_ENV === 'development';
  // Same for `start` and `build`; neither value depends on the environment.
  const stamp = buildStamp(siteDir);

  // `docusaurus start` has no built HTML, so we approximate the index from
  // markdown sources and serve it through an extra static directory.
  const devStaticDir = path.join(generatedFilesDir, PLUGIN_NAME, 'static');
  if (isDevServer && !siteConfig.staticDirectories.includes(devStaticDir)) {
    siteConfig.staticDirectories.push(devStaticDir);
  }

  /** The env file's path relative to the site root, or null when it is outside baseUrl. */
  const envRelPath = (() => {
    const url = envFileUrl(baseUrl, options.envFile);
    return url.startsWith(baseUrl) ? url.slice(baseUrl.length) : null;
  })();

  function writeDevEnvFile() {
    const env = devEnvFile(options);
    if (!env) {
      if (envRelPath) rmSync(path.join(devStaticDir, envRelPath), { force: true });
      return;
    }
    if (!envRelPath) {
      log.warn(`envFile ${options.envFile} is outside baseUrl; the dev server can't serve it.`);
      return;
    }
    const file = path.join(devStaticDir, envRelPath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(env, null, 2) + '\n');
    log.info(`dev environment file: ${options.endpoint} (model ${options.chatModel})`);
  }

  /** An environment file in the build would be deployed everywhere and shadow the server's. */
  function assertNoEnvFileShipped(
    outDir: string,
    configured = options.envFile,
    what = 'environment file',
  ) {
    const url = envFileUrl(baseUrl, configured);
    if (!url.startsWith(baseUrl)) return;
    const file = path.join(outDir, url.slice(baseUrl.length));
    if (existsSync(file)) {
      throw new Error(
        `[${PLUGIN_NAME}] The build contains the ${what} ${path.relative(siteDir, file)}. ` +
          'It must live on each web server, outside the deployed site (plan D6). ' +
          'Remove it from static/ (or wherever it comes from) and map it on the server instead.',
      );
    }
  }

  return {
    name: PLUGIN_NAME,

    getThemePath: () => fileURLToPath(new URL('./theme', import.meta.url)),
    getTypeScriptThemePath: () => fileURLToPath(new URL('../src/theme', import.meta.url)),
    getPathsToWatch: () => [path.join(skillsDir, '**/*.{md,mdx}')],
    getClientModules: () => [
      fileURLToPath(new URL('./client/siteInit.js', import.meta.url)),
      fileURLToPath(new URL('./client/styles.css', import.meta.url)),
    ],

    async loadContent() {
      try {
        return { skills: await loadSkills(siteDir, options.skills) };
      } catch (err) {
        if (err instanceof SkillValidationError) {
          throw new Error(`[${PLUGIN_NAME}] ${err.message}`, { cause: err });
        }
        throw err;
      }
    },

    async contentLoaded({ content, actions }) {
      // No endpoint, model or proxy URL is baked into the build: they come from the
      // environment file at runtime (D6), so one build serves every environment.
      const config: ClientConfig = {
        aiEnabled: false,
        pluginVersion: PLUGIN_VERSION,
        gitSha: stamp.gitSha,
        builtAt: stamp.builtAt,
        envFileUrl: envFileUrl(baseUrl, options.envFile),
        servicesFileUrl: envFileUrl(baseUrl, options.servicesFile),
        ...(options.docsOwner?.trim() ? { docsOwner: options.docsOwner.trim() } : {}),
        aboutRoute: joinUrl(baseUrl, options.aboutRoute),
        servicesRoute: joinUrl(baseUrl, options.services.routePath),
        apiKeyHelpUrl: options.apiKeyHelpUrl,
        apiKeyCheckPath: options.apiKeyCheckPath,
        onboarding: options.onboarding,
        keyLockedMatcher: options.keyLockedMatcher,
        chatPageRoute: joinUrl(baseUrl, options.chatPageRoute),
        searchPageRoute: joinUrl(baseUrl, options.search.pageRoute),
        searchPlaceholder: options.search.placeholder,
        searchHotkeys: options.search.hotkeys,
        navbarResults: options.search.navbarResults,
        searchDefaultAction: options.search.defaultAction,
        systemPromptExtra: options.systemPromptExtra,
        maxToolRounds: options.maxToolRounds,
        pageContextChars: options.pageContextChars,
        toolResultChars: options.toolResultChars,
        skills: content.skills,
        dataPath: joinUrl(baseUrl, DATA_DIR) + '/',
        chatHistory: options.chatHistory,
        worklog: { ...options.worklog, route: joinUrl(baseUrl, options.worklog.route) },
        incident: { ...options.incident, route: joinUrl(baseUrl, options.incident.route) },
        ...(options.feedback && options.feedback.enabled !== false
          ? { feedback: { target: options.feedback.target ?? { kind: 'mailto' as const } } }
          : {}),
      };
      actions.setGlobalData(config);
      actions.addRoute({
        path: config.searchPageRoute,
        component: '@theme/AiAgentSearchPage',
        exact: true,
      });
      if (config.worklog.enabled) {
        actions.addRoute({
          path: config.worklog.route,
          component: '@theme/AiAgentWorklogPage',
          exact: true,
        });
      }
      if (config.incident.enabled) {
        actions.addRoute({
          path: config.incident.route,
          component: '@theme/AiAgentIncidentPage',
          exact: true,
        });
      }
      // Always registered: whether AI is on is only known at runtime.
      actions.addRoute({
        path: config.chatPageRoute,
        component: '@theme/AiAgentChatPage',
        exact: true,
      });
      // Always registered, like About: whether a services file exists is only known at runtime.
      actions.addRoute({
        path: config.servicesRoute,
        component: '@theme/AiAgentServicesPage',
        exact: true,
      });
      actions.addRoute({
        path: config.aboutRoute,
        component: '@theme/AiAgentAboutPage',
        exact: true,
      });
    },

    async allContentLoaded({ allContent }) {
      if (!isDevServer) return;
      const docsContents = Object.values(allContent['docusaurus-plugin-content-docs'] ?? {});
      const docs = collectDocs(docsContents);
      await addCommits(siteDir, docs, (l) => log.info(l));
      const steps = await resolveProcedures(siteDir, docs, options.procedure);
      const inputs = await collectFromSources(siteDir, docs);
      const data = buildIndexData(inputs, steps, options, baseUrl);
      await writeIndexFiles(devStaticDir, data);
      log.info(`dev index: ${data.manifest.pages.length} pages (approximated from sources)`);
      writeDevEnvFile();
    },

    async postBuild({ outDir, routesPaths, routesBuildMetadata, plugins }) {
      assertNoEnvFileShipped(outDir);
      assertNoEnvFileShipped(outDir, options.servicesFile, 'services file');
      const devOnly = DEV_ONLY_AI_OPTIONS.filter((k) => options[k] !== undefined);
      if (devOnly.length) {
        log.warn(
          `${devOnly.join(', ')}: used by \`docusaurus start\` only, and ignored in this build. ` +
            `AI settings are read at runtime from ${envFileUrl(baseUrl, options.envFile)} on each server. ` +
            'Plugin options are visible in the site bundle, so leave them unset in production.',
        );
      }
      const docsContents = plugins
        .filter((p) => p.name === 'docusaurus-plugin-content-docs')
        .map((p) => p.content);
      const docs = collectDocs(docsContents);
      const docsByPermalink = new Map(docs.map((d) => [normalizeRoute(d.permalink), d]));
      await addCommits(siteDir, docs, (l) => log.info(l));
      const steps = await resolveProcedures(siteDir, docs, options.procedure);
      const inputs = await collectFromBuild({
        outDir,
        baseUrl,
        routesPaths,
        noIndex: (r) => routesBuildMetadata?.[r]?.noIndex ?? false,
        docsByPermalink,
        opts: options,
      });
      const data = buildIndexData(inputs, steps, options, baseUrl);
      const pointer = await writeIndexFiles(outDir, data);
      log.info(
        `indexed ${data.manifest.pages.length} pages / ${data.chunks.chunks.length} chunks (v${pointer.version})`,
      );
      try {
        const summary = formatSummary(
          summarizeOwnership(data.manifest.pages, new Date(), reviewProblems(docs)),
        );
        if (summary) log.info(summary);
      } catch {
        /* the summary is information only */
      }
      if (options.embeddings.enabled) {
        log.warn(
          'embeddings.enabled is set, but build-time embeddings are not implemented yet (Phase 2).',
        );
      }
    },

    extendCli(cli) {
      cli
        .command('ai-agent:validate')
        .description('Validate AI agent skill files without building the site')
        .action(async () => {
          try {
            const skills = await loadSkills(siteDir, options.skills);
            log.info(
              `${skills.length} skill(s) valid: ${skills.map((s) => '/' + s.command).join(', ')}`,
            );
          } catch (err) {
            console.error(err instanceof Error ? err.message : err);
            process.exit(1);
          }
        });
    },
  };
}
