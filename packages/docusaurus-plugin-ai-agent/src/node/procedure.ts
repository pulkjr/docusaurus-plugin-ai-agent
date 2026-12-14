import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProcedureStep } from '../shared/types.js';

/** Minimal view of a doc from the content-docs plugin. */
export interface DocMeta {
  source: string; // '@site/docs/foo.md'
  permalink: string;
  title: string;
  description?: string;
  frontMatter: Record<string, unknown>;
  tags: { label: string }[];
  /** From the docs plugin (`showLastUpdateTime`): epoch ms (some versions give seconds). */
  lastUpdatedAt?: number | null;
  /** From the docs plugin's `editUrl` option. */
  editUrl?: string;
  /** Short hash of the last commit touching the source, filled in by the build (revision.ts). */
  commit?: string;
}

export interface ProcedureOptions {
  frontMatterKey: string;
  value: string;
  includePattern: string;
}

export function resolveSourcePath(siteDir: string, source: string): string {
  return path.resolve(siteDir, source.replace(/^@site[\\/]/, ''));
}

export function isProcedure(doc: DocMeta, opts: ProcedureOptions): boolean {
  return String(doc.frontMatter[opts.frontMatterKey] ?? '') === opts.value;
}

/** Parse `include::[title](./path.md)` lines from procedure markdown, in order. */
export function parseIncludes(
  markdown: string,
  includePattern: string,
): { title: string; ref: string }[] {
  const re = new RegExp(includePattern, 'gm');
  const out: { title: string; ref: string }[] = [];
  for (const m of markdown.matchAll(re)) {
    const title = (m[1] ?? '').trim();
    const ref = (m[2] ?? '').trim();
    if (ref) out.push({ title, ref });
  }
  return out;
}

/**
 * Resolve the ordered steps of every procedure doc.
 *
 * Steps are matched (in priority order) to:
 *  1. a doc with the same file name in the procedure's own directory
 *     (the build-time copy of an included file), then
 *  2. the doc at the include's resolved path.
 * Unresolved steps keep their title and no URL; they can later be mapped to
 * an anchor on the procedure page itself.
 */
export async function resolveProcedures(
  siteDir: string,
  docs: DocMeta[],
  opts: ProcedureOptions,
): Promise<Map<string, ProcedureStep[]>> {
  const bySource = new Map<string, DocMeta>();
  for (const d of docs) bySource.set(resolveSourcePath(siteDir, d.source), d);

  const result = new Map<string, ProcedureStep[]>();
  for (const doc of docs) {
    if (!isProcedure(doc, opts)) continue;
    const abs = resolveSourcePath(siteDir, doc.source);
    let markdown: string;
    try {
      markdown = await readFile(abs, 'utf8');
    } catch {
      continue;
    }
    const dir = path.dirname(abs);
    const steps: ProcedureStep[] = parseIncludes(markdown, opts.includePattern).map(
      ({ title, ref }) => {
        const cleanRef = ref.split('#')[0] ?? ref;
        const copy = bySource.get(path.join(dir, path.basename(cleanRef)));
        const original = bySource.get(path.resolve(dir, cleanRef));
        const target = copy && copy !== doc ? copy : original;
        // A copy sitting next to the procedure stands in for an original elsewhere: keep a
        // pointer to that original so the owner email can name the real source file.
        const copyOf =
          target && target === copy && original && original !== copy
            ? original.permalink
            : undefined;
        return {
          title: title || target?.title || path.basename(cleanRef),
          url: target?.permalink,
          ...(copyOf ? { copyOf } : {}),
        };
      },
    );
    result.set(doc.permalink, steps);
  }
  return result;
}
