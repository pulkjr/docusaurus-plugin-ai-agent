/**
 * Doc ownership and review dates (plan E4, decision D5). Owner resolution never fails
 * a build: an unusable value is ignored and the next source in the chain is used.
 */
import type { DocPage, OwnerSource } from '../shared/types.js';

const DAY = 86_400_000;
const UNIT_DAYS = { d: 1, w: 7, m: 30, y: 365 } as const;

/**
 * "90d", "12w", "6m" (30-day months) or "1y" (365 days) → days. Anything else → null.
 * The unit is required; the count is a whole number from 1 to 3650 days.
 */
export function parseCadenceDays(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d{1,4})\s*([dwmy])\s*$/i.exec(v);
  if (!m) return null;
  const days = Number(m[1]) * UNIT_DAYS[m[2]!.toLowerCase() as keyof typeof UNIT_DAYS];
  return days >= 1 && days <= 3650 ? days : null;
}

/**
 * A front matter date (YAML dates arrive as Date objects, read by their UTC date) →
 * "YYYY-MM-DD", or null. A string keeps the date as written (a time zone never shifts the
 * day) and an impossible date such as 2026-02-30 is rejected, not rolled over.
 */
export function parseReviewDate(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?![\d])/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** lastReviewed + cadence, as "YYYY-MM-DD". */
export function reviewDueDate(lastReviewed: string, cadenceDays: number): string {
  return new Date(Date.parse(lastReviewed) + cadenceDays * DAY).toISOString().slice(0, 10);
}

/** "a@x.com, B" | ["a@x.com", "B"] → trimmed, de-duplicated list. Other types give []. */
export function ownersOf(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;]/) : [];
  return Array.from(
    new Set(
      list
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ).slice(0, 20);
}

export interface OwnerChoice {
  owners: string[];
  /** Undefined when nobody is named anywhere (no `docsOwner` either). */
  source?: OwnerSource;
}

/** Front matter `owner`, then the procedure's owners, then the site's `docsOwner`. */
export function resolveOwners(args: {
  doc: unknown;
  procedure?: string[];
  docsOwner?: string;
}): OwnerChoice {
  const own = ownersOf(args.doc);
  if (own.length) return { owners: own, source: 'doc' };
  if (args.procedure?.length) return { owners: args.procedure, source: 'procedure' };
  const fallback = ownersOf(args.docsOwner);
  return fallback.length ? { owners: fallback, source: 'default' } : { owners: [] };
}

/** Docs whose `reviewCadence` / `lastReviewed` are present but unusable (ignored by the indexer). */
export function reviewProblems(
  docs: { permalink: string; frontMatter: Record<string, unknown> }[],
): {
  badCadence: string[];
  badReviewed: string[];
} {
  const out = { badCadence: [] as string[], badReviewed: [] as string[] };
  for (const d of docs) {
    const c = d.frontMatter.reviewCadence;
    const r = d.frontMatter.lastReviewed;
    if (c != null && c !== '' && parseCadenceDays(c) === null) out.badCadence.push(d.permalink);
    if (r != null && r !== '' && parseReviewDate(r) === null) out.badReviewed.push(d.permalink);
  }
  return out;
}

export interface ReviewSummary {
  defaultOwner: string[];
  overdue: { url: string; due: string }[];
  badCadence: string[];
  badReviewed: string[];
  unresolvedIncludes: { procedure: string; step: string }[];
  noOwner: string[];
}

/** Everything the build should mention about ownership and reviews. Pure; never throws. */
export function summarizeOwnership(
  pages: DocPage[],
  now: Date = new Date(),
  problems: { badCadence: string[]; badReviewed: string[] } = { badCadence: [], badReviewed: [] },
): ReviewSummary {
  const today = now.toISOString().slice(0, 10);
  const s: ReviewSummary = {
    defaultOwner: [],
    overdue: [],
    badCadence: problems.badCadence,
    badReviewed: problems.badReviewed,
    unresolvedIncludes: [],
    noOwner: [],
  };
  for (const p of pages) {
    if (p.ownerSource === 'default') s.defaultOwner.push(p.url);
    if (!p.owners?.length) s.noOwner.push(p.url);
    if (p.reviewDue && p.reviewDue < today) s.overdue.push({ url: p.url, due: p.reviewDue });
    for (const st of p.steps ?? []) {
      if (!st.url) s.unresolvedIncludes.push({ procedure: p.url, step: st.title });
    }
  }
  return s;
}

/** The info block printed after indexing; null when there is nothing to say. */
export function formatSummary(s: ReviewSummary, maxListed = 5): string | null {
  const list = (items: string[]) =>
    items
      .slice(0, maxListed)
      .map((i) => `    ${i}`)
      .concat(items.length > maxListed ? [`    … and ${items.length - maxListed} more`] : []);
  const lines: string[] = [];
  if (s.defaultOwner.length) {
    lines.push(
      `  ${s.defaultOwner.length} doc(s) use the default owner (docsOwner):`,
      ...list(s.defaultOwner),
    );
  }
  if (s.noOwner.length) {
    lines.push(
      `  ${s.noOwner.length} doc(s) have no owner (set docsOwner or an owner in front matter):`,
      ...list(s.noOwner),
    );
  }
  if (s.overdue.length) {
    lines.push(
      `  ${s.overdue.length} review(s) overdue:`,
      ...list(s.overdue.map((o) => `${o.url} (was due ${o.due})`)),
    );
  }
  if (s.badCadence.length) {
    lines.push(
      `  ${s.badCadence.length} doc(s) have an invalid reviewCadence, ignored (use 90d, 12w, 6m or 1y):`,
      ...list(s.badCadence),
    );
  }
  if (s.badReviewed.length) {
    lines.push(
      `  ${s.badReviewed.length} doc(s) have an invalid lastReviewed, ignored (use YYYY-MM-DD):`,
      ...list(s.badReviewed),
    );
  }
  if (s.unresolvedIncludes.length) {
    lines.push(
      `  ${s.unresolvedIncludes.length} include:: step(s) did not resolve to a doc:`,
      ...list(s.unresolvedIncludes.map((u) => `${u.procedure}: ${u.step}`)),
    );
  }
  return lines.length ? ['docs ownership and review:', ...lines].join('\n') : null;
}
