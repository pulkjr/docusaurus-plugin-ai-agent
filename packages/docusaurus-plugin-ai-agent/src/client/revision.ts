/** The doc revision a record was written against (plan E1): "rev a1b2c3d, updated 2026-12-01". */
import type { DocRevision } from '../shared/types.js';

/** The revision fields of a page (or any object carrying them); undefined when it has none. */
export function revisionOf(
  p: { commit?: string; lastUpdatedAt?: string } | null | undefined,
): DocRevision | undefined {
  if (!p) return undefined;
  const commit = typeof p.commit === 'string' && /^[0-9a-f]{4,40}$/i.test(p.commit) ? p.commit : '';
  const at = typeof p.lastUpdatedAt === 'string' ? p.lastUpdatedAt.slice(0, 10) : '';
  const lastUpdatedAt = /^\d{4}-\d{2}-\d{2}$/.test(at) ? p.lastUpdatedAt : undefined;
  if (!commit && !lastUpdatedAt) return undefined;
  return { ...(commit ? { commit } : {}), ...(lastUpdatedAt ? { lastUpdatedAt } : {}) };
}

/** "rev a1b2c3d, updated 2026-12-01", with whichever part is known; '' when neither is. */
export function revisionText(r: DocRevision | null | undefined): string {
  const v = revisionOf(r);
  if (!v) return '';
  const parts = [
    v.commit ? `rev ${v.commit.slice(0, 12)}` : '',
    v.lastUpdatedAt ? `updated ${v.lastUpdatedAt.slice(0, 10)}` : '',
  ];
  return parts.filter(Boolean).join(', ');
}
