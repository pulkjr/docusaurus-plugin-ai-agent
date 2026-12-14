/**
 * Filtering, ordering and deep links for the environment tools (plan G2/G3).
 * Pure, so it is unit tested and shared by the navbar menu and the /services page.
 */
import type { ServiceItem, ServicesFile } from '../shared/servicesFile.js';

/** More items than this and the navbar menu shows a filter box. */
export const MENU_FILTER_THRESHOLD = 10;

export interface ServiceSection {
  /** A stable key: the group id (or a name-based fallback), or `pinned`. */
  id: string;
  name: string;
  items: ServiceItem[];
}

/** The host of a service URL, for display and matching. Empty for an unparsable URL. */
export function serviceHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

const norm = (s: string) => s.toLowerCase();

/** True when every word of `q` appears in the item's name, description, tags or host. */
export function itemMatchesText(item: ServiceItem, q: string): boolean {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm(
    [item.name, item.description ?? '', ...(item.tags ?? []), serviceHost(item.url)].join('\n'),
  );
  return words.every((w) => hay.includes(w));
}

export function itemHasTag(item: ServiceItem, tag: string): boolean {
  if (!tag) return true;
  const t = norm(tag);
  return (item.tags ?? []).some((x) => norm(x) === t);
}

/** Every tag in the file, once each (first spelling wins), sorted. */
export function allTags(file: ServicesFile): string[] {
  const seen = new Map<string, string>();
  for (const g of file.groups)
    for (const it of g.items)
      for (const t of it.tags ?? []) if (!seen.has(norm(t))) seen.set(norm(t), t);
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export function countItems(sections: { items: unknown[] }[]): number {
  return sections.reduce((n, s) => n + s.items.length, 0);
}

function groupId(g: { id?: string; name: string }, index: number): string {
  return g.id ?? `group-${index}`;
}

/**
 * The page's sections: every group in file order, items matching the text and tag,
 * pinned items first inside their group. Groups left empty are dropped.
 */
export function pageSections(
  file: ServicesFile,
  filter: { q?: string; tag?: string } = {},
): ServiceSection[] {
  const out: ServiceSection[] = [];
  file.groups.forEach((g, i) => {
    const items = g.items.filter(
      (it) => itemMatchesText(it, filter.q ?? '') && itemHasTag(it, filter.tag ?? ''),
    );
    const sorted = items.filter((it) => it.pinned).concat(items.filter((it) => !it.pinned));
    if (sorted.length) out.push({ id: groupId(g, i), name: g.name, items: sorted });
  });
  return out;
}

/**
 * The navbar menu's sections: a "Pinned" section first (all pinned items, in file
 * order), then each group in file order. A pinned item is listed once, under Pinned.
 */
export function menuSections(file: ServicesFile, q = ''): ServiceSection[] {
  const out: ServiceSection[] = [];
  const pinned: ServiceItem[] = [];
  const rest: ServiceSection[] = [];
  file.groups.forEach((g, i) => {
    const items = g.items.filter((it) => itemMatchesText(it, q));
    const own = items.filter((it) => !it.pinned);
    pinned.push(...items.filter((it) => it.pinned));
    if (own.length) rest.push({ id: groupId(g, i), name: g.name, items: own });
  });
  if (pinned.length) out.push({ id: 'pinned', name: 'Pinned', items: pinned });
  return out.concat(rest);
}

export function totalItems(file: ServicesFile): number {
  return file.groups.reduce((n, g) => n + g.items.length, 0);
}

/** Reads `?q=` and `?tag=` from a query string. Anything else is ignored. */
export function parseServicesQuery(search: string): { q: string; tag: string } {
  const p = new URLSearchParams(search);
  return { q: (p.get('q') ?? '').slice(0, 200), tag: (p.get('tag') ?? '').slice(0, 40) };
}

/** The query string (with `?`, or empty) for a filter state. */
export function buildServicesQuery(f: { q: string; tag: string }): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q);
  if (f.tag) p.set('tag', f.tag);
  const s = p.toString();
  return s ? `?${s}` : '';
}
