import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { extractPage, type ExtractedPage, type ExtractedSection } from './html.js';
import { chunkSections } from './chunk.js';
import { slugify } from './slug.js';
import { resolveSourcePath, type DocMeta } from './procedure.js';
import {
  ownersOf,
  parseCadenceDays,
  parseReviewDate,
  resolveOwners,
  reviewDueDate,
} from './ownership.js';
import type { PluginOptions } from '../options.js';
import type {
  ChunksFile,
  DocChunk,
  DocPage,
  IndexPointer,
  Manifest,
  ProcedureStep,
} from '../shared/types.js';
import { DATA_DIR, POINTER_FILE } from '../shared/types.js';

export interface PageInput {
  url: string;
  page: ExtractedPage;
  meta?: DocMeta;
}

/** Epoch ms or seconds (docs plugin versions differ) → ISO string; undefined if unusable. */
export function isoFromDocs(v: unknown): string | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return undefined;
  const d = new Date(v < 1e11 ? v * 1000 : v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function normalizeRoute(url: string): string {
  const noHash = url.split('#')[0]?.split('?')[0] ?? url;
  return noHash.length > 1 ? noHash.replace(/\/+$/, '') : noHash;
}

export function shouldIndex(route: string, baseUrl: string, opts: PluginOptions['index']): boolean {
  const rel = '/' + route.slice(baseUrl.length).replace(/^\/+/, '');
  // "/docs/foo" matches that route and everything below it;
  // "**/tags" matches a "tags" path segment at any depth.
  const matches = (pattern: string) => {
    if (pattern.startsWith('**/')) {
      const seg = '/' + pattern.slice(3).replace(/\/+$/, '');
      return rel.includes(seg + '/') || rel.endsWith(seg);
    }
    return rel === pattern || rel.startsWith(pattern.replace(/\/?$/, '/'));
  };
  if (rel === '/404' || rel === '/404.html') return false;
  if (opts.excludeRoutes.some(matches)) return false;
  if (opts.includeRoutes.length && !opts.includeRoutes.some(matches)) return false;
  return true;
}

function titleCase(s: string): string {
  return s.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Pure: turn extracted pages into the manifest + chunk list. */
export function buildIndexData(
  inputs: PageInput[],
  steps: Map<string, ProcedureStep[]>,
  opts: PluginOptions,
  baseUrl: string,
): { manifest: Omit<Manifest, 'version'>; chunks: Omit<ChunksFile, 'version'> } {
  const pages: DocPage[] = [];
  const chunks: DocChunk[] = [];
  const byUrl = new Map<string, DocPage>();

  inputs
    .slice()
    .sort((a, b) => a.url.localeCompare(b.url))
    .forEach(({ url, page, meta }) => {
      const route = normalizeRoute(url);
      if (byUrl.has(route)) return;
      const fm = meta?.frontMatter ?? {};
      const boost = opts.index.boost.reduce(
        (acc, r) => (String(fm[r.frontMatterKey]) === String(r.value) ? acc * r.factor : acc),
        1,
      );
      const firstSeg = route.slice(baseUrl.length).split('/').find(Boolean);
      const typeVal = fm[opts.procedure.frontMatterKey];
      const docPage: DocPage = {
        id: pages.length,
        url: route,
        title: meta?.title ?? page.title,
        description: meta?.description || page.description,
        section: page.breadcrumbs[0] ?? (firstSeg ? titleCase(firstSeg) : undefined),
        tags: meta?.tags.map((t) => t.label) ?? [],
        type: typeof typeVal === 'string' ? typeVal : undefined,
        headings: page.headings,
        boost,
      };
      const owners = ownersOf(fm[opts.procedure.ownerKey]);
      if (owners.length) {
        docPage.owners = owners;
        docPage.ownerSource = 'doc';
      }
      if (meta?.source) docPage.sourcePath = meta.source.replace(/^@site[\\/]/, '');
      const updated = isoFromDocs(meta?.lastUpdatedAt);
      if (updated) docPage.lastUpdatedAt = updated;
      if (meta?.commit) docPage.commit = meta.commit;
      if (typeof meta?.editUrl === 'string' && meta.editUrl) docPage.editUrl = meta.editUrl;
      const reviewed = parseReviewDate(fm.lastReviewed);
      if (reviewed) docPage.lastReviewed = reviewed;
      const cadence = parseCadenceDays(fm.reviewCadence);
      if (cadence && typeof fm.reviewCadence === 'string') {
        docPage.reviewCadence = fm.reviewCadence.trim();
        if (reviewed) docPage.reviewDue = reviewDueDate(reviewed, cadence);
      }
      pages.push(docPage);
      byUrl.set(route, docPage);
      for (const c of chunkSections(page.sections, opts.index.chunkChars)) {
        chunks.push({ id: chunks.length, pageId: docPage.id, ...c });
      }
    });

  for (const [procUrl, procSteps] of steps) {
    const proc = byUrl.get(normalizeRoute(procUrl));
    if (!proc) continue;
    proc.steps = procSteps.map((s) => {
      if (s.url) {
        const { copyOf, ...rest } = s;
        return {
          ...rest,
          url: normalizeRoute(s.url),
          ...(copyOf ? { copyOf: normalizeRoute(copyOf) } : {}),
        };
      }
      // Included inline? Map to a heading anchor on the procedure page.
      const slug = slugify(s.title);
      const h = proc.headings.find((x) => x.id === slug || slugify(x.text) === slug);
      return h ? { ...s, url: `${proc.url}#${h.id}` } : s;
    });
    for (const s of proc.steps) {
      if (!s.url) continue;
      const stepPage = byUrl.get(normalizeRoute(s.url));
      if (stepPage && stepPage !== proc) {
        stepPage.partOf = Array.from(new Set([...(stepPage.partOf ?? []), proc.url]));
        if (s.copyOf) stepPage.copyOf = normalizeRoute(s.copyOf);
        if (!stepPage.owners && proc.owners?.length && proc.ownerSource !== 'default') {
          stepPage.owners = proc.owners;
          stepPage.ownerSource = 'procedure';
        }
      }
    }
  }
  // Last in the chain: the site-wide owner, so every doc has a recipient when docsOwner is set.
  for (const p of pages) {
    if (p.owners?.length) continue;
    const r = resolveOwners({ doc: undefined, docsOwner: opts.docsOwner });
    if (r.source) {
      p.owners = r.owners;
      p.ownerSource = r.source;
    }
  }
  return { manifest: { pages }, chunks: { chunks } };
}

export { ownersOf };

function hash(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 12);
}

/** Hashed index sets kept in dev: the current one plus the two before it. */
export const KEEP_INDEX_SETS = 3;

/**
 * Deletes hashed manifest/chunks files except the newest KEEP_INDEX_SETS sets (by mtime).
 * A set is a manifest plus a chunks file written together; `current` always counts and is kept.
 */
async function pruneOldSets(dir: string, current: string[]): Promise<void> {
  const files = await readdir(dir).catch(() => [] as string[]);
  const info = await Promise.all(
    files
      .filter((f) => /^(manifest|chunks)\.[0-9a-f]+\.json$/.test(f))
      .map(async (f) => ({
        f,
        t: (await stat(path.join(dir, f)).catch(() => null))?.mtimeMs ?? 0,
      })),
  );
  const newest = (kind: string) =>
    info
      .filter((i) => i.f.startsWith(`${kind}.`) && !current.includes(i.f))
      .sort((a, b) => b.t - a.t || (a.f < b.f ? 1 : -1))
      .slice(0, KEEP_INDEX_SETS - 1)
      .map((i) => i.f);
  const keep = new Set([...current, ...newest('manifest'), ...newest('chunks')]);
  for (const i of info) if (!keep.has(i.f)) await rm(path.join(dir, i.f), { force: true });
}

/** Write content-hashed data files plus the fixed-name pointer. Returns the pointer. */
export async function writeIndexFiles(
  outDir: string,
  data: ReturnType<typeof buildIndexData>,
): Promise<IndexPointer> {
  const dir = path.join(outDir, DATA_DIR);
  await mkdir(dir, { recursive: true });
  const version = hash(JSON.stringify(data));
  const manifestJson = JSON.stringify({ version, ...data.manifest } satisfies Manifest);
  const chunksJson = JSON.stringify({ version, ...data.chunks } satisfies ChunksFile);
  const manifestName = `manifest.${hash(manifestJson)}.json`;
  const chunksName = `chunks.${hash(chunksJson)}.json`;
  await writeFile(path.join(dir, manifestName), manifestJson);
  await writeFile(path.join(dir, chunksName), chunksJson);
  const pointer: IndexPointer = {
    version,
    generatedAt: new Date().toISOString(),
    manifest: manifestName,
    chunks: chunksName,
  };
  // In dev the folder persists across rebuilds: keep the newest few sets so an open tab can
  // still fetch the files its pointer named. (`docusaurus build` empties the folder; keeping
  // old files across deploys is a deploy-side job, see docs/operations.md.)
  await pruneOldSets(dir, [manifestName, chunksName]);
  await writeFile(path.join(dir, POINTER_FILE), JSON.stringify(pointer));
  return pointer;
}

async function readFirst(paths: string[]): Promise<string | undefined> {
  for (const p of paths) {
    try {
      return await readFile(p, 'utf8');
    } catch {
      /* try next */
    }
  }
  return undefined;
}

/** Production: read every built route's HTML. */
export async function collectFromBuild(args: {
  outDir: string;
  baseUrl: string;
  routesPaths: string[];
  noIndex: (route: string) => boolean;
  docsByPermalink: Map<string, DocMeta>;
  opts: PluginOptions;
}): Promise<PageInput[]> {
  const { outDir, baseUrl, routesPaths, opts } = args;
  const inputs: PageInput[] = [];
  const routes = Array.from(new Set(routesPaths)).filter(
    (r) => shouldIndex(r, baseUrl, opts.index) && !args.noIndex(r),
  );
  await Promise.all(
    routes.map(async (route) => {
      const rel = route.slice(baseUrl.length).replace(/^\/+|\/+$/g, '');
      const html = await readFirst([
        path.join(outDir, rel, 'index.html'),
        path.join(outDir, `${rel}.html`),
      ]);
      if (!html) return;
      const page = extractPage(html, opts.index.contentSelector);
      if (!page || !page.sections.some((s) => s.text)) return;
      inputs.push({ url: route, page, meta: args.docsByPermalink.get(normalizeRoute(route)) });
    }),
  );
  return inputs;
}

/** Dev mode: approximate the index from markdown sources (no built HTML exists). */
export async function collectFromSources(siteDir: string, docs: DocMeta[]): Promise<PageInput[]> {
  const inputs: PageInput[] = [];
  for (const doc of docs) {
    let raw: string;
    try {
      raw = await readFile(resolveSourcePath(siteDir, doc.source), 'utf8');
    } catch {
      continue;
    }
    const body = matter(raw).content.replace(/^(import|export)\s.*$/gm, '');
    const sections: ExtractedSection[] = [];
    const headings: ExtractedPage['headings'] = [];
    let cur: ExtractedSection = { anchor: '', heading: doc.title, level: 1, text: '' };
    const lines: string[] = [];
    const flush = () => {
      cur.text = lines.join('\n').trim();
      sections.push(cur);
      lines.length = 0;
    };
    let inFence = false;
    for (const line of body.split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      const m = !inFence && /^(#{1,3})\s+(.+?)\s*(?:\{#([\w-]+)\})?\s*$/.exec(line);
      if (m) {
        flush();
        const text = (m[2] ?? '').trim();
        const id = m[3] ?? slugify(text);
        const level = (m[1] ?? '#').length;
        cur = { anchor: level === 1 ? '' : id, heading: text, level, text: '' };
        if (level > 1) headings.push({ id, text, level });
      } else {
        lines.push(line.replace(/<\/?[A-Z][^>]*>/g, ''));
      }
    }
    flush();
    inputs.push({
      url: doc.permalink,
      meta: doc,
      page: { title: doc.title, description: doc.description, breadcrumbs: [], headings, sections },
    });
  }
  return inputs;
}
