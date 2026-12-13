/**
 * Which docs an agent answer rests on (plan E1): pages it linked to, plus pages its tools
 * opened (`get_doc`, `get_procedure`). Only pages that exist in the loaded index are kept,
 * so what is recorded is the site's own URLs, never an address the model made up.
 */
import { findPage, type DocsData } from './data.js';

export const MAX_CITED = 20;

const TOOLS_THAT_OPEN_PAGES = new Set(['get_doc', 'get_procedure']);

/** Link targets in markdown: `[text](target)`. */
function linkTargets(answer: string): string[] {
  const out: string[] = [];
  for (const m of answer.matchAll(/\]\(\s*<?([^)\s>]+)/g)) out.push(m[1] ?? '');
  return out;
}

export function citedUrls(
  data: DocsData,
  answer: string,
  toolCalls: { name: string; args: Record<string, unknown> }[],
): string[] {
  const candidates = [
    ...linkTargets(answer),
    ...toolCalls
      .filter((t) => TOOLS_THAT_OPEN_PAGES.has(t.name))
      .map((t) => (typeof t.args.url === 'string' ? t.args.url : '')),
  ];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c || !c.startsWith('/')) continue;
    const page = findPage(data, c);
    if (page) seen.add(page.url);
    if (seen.size >= MAX_CITED) break;
  }
  return Array.from(seen);
}
