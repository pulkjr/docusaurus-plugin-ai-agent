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
import { DATA_DIR, PLUGIN_NAME, type ClientConfig, type Skill } from './shared/types.js';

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

  // `docusaurus start` has no built HTML, so we approximate the index from
  // markdown sources and serve it through an extra static directory.
  const devStaticDir = path.join(generatedFilesDir, PLUGIN_NAME, 'static');
  if (isDevServer && !siteConfig.staticDirectories.includes(devStaticDir)) {
    siteConfig.staticDirectories.push(devStaticDir);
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
      const config: ClientConfig = {
        aiEnabled: Boolean(options.endpoint && options.chatModel),
        endpoint: options.endpoint?.replace(/\/+$/, ''),
        chatModel: options.chatModel,
        embeddingModel: options.embeddingModel,
        apiKeyHelpUrl: options.apiKeyHelpUrl,
        apiKeyUnlockUrl: options.apiKeyUnlockUrl,
        apiKeyCheckPath: options.apiKeyCheckPath,
        onboarding: options.onboarding,
        keyLockedMatcher: options.keyLockedMatcher,
        modelAllowlist: options.modelAllowlist,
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
      if (config.aiEnabled) {
        actions.addRoute({
          path: config.chatPageRoute,
          component: '@theme/AiAgentChatPage',
          exact: true,
        });
      }
    },

    async allContentLoaded({ allContent }) {
      if (!isDevServer) return;
      const docsContents = Object.values(allContent['docusaurus-plugin-content-docs'] ?? {});
      const docs = collectDocs(docsContents);
      const steps = await resolveProcedures(siteDir, docs, options.procedure);
      const inputs = await collectFromSources(siteDir, docs);
      const data = buildIndexData(inputs, steps, options, baseUrl);
      await writeIndexFiles(devStaticDir, data);
      log.info(`dev index: ${data.manifest.pages.length} pages (approximated from sources)`);
    },

    async postBuild({ outDir, routesPaths, routesBuildMetadata, plugins }) {
      const docsContents = plugins
        .filter((p) => p.name === 'docusaurus-plugin-content-docs')
        .map((p) => p.content);
      const docs = collectDocs(docsContents);
      const docsByPermalink = new Map(docs.map((d) => [normalizeRoute(d.permalink), d]));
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
