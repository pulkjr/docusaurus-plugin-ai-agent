import { parse, NodeType, type HTMLElement, type Node } from 'node-html-parser';
import type { DocHeading } from '../shared/types.js';

export interface ExtractedSection {
  anchor: string;
  heading: string;
  level: number;
  text: string;
}

export interface ExtractedPage {
  title: string;
  description?: string;
  breadcrumbs: string[];
  headings: DocHeading[];
  sections: ExtractedSection[];
}

/** Elements whose content never belongs in the index. */
const REMOVE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'svg',
  'button',
  'nav',
  'footer',
  '.hash-link',
  '.theme-doc-toc-mobile',
  '.theme-doc-footer',
  '.theme-doc-breadcrumbs',
  '.theme-doc-version-badge',
  '.theme-doc-version-banner',
  '.pagination-nav',
  '.theme-edit-this-page',
  '.theme-last-updated',
  '[aria-hidden="true"]',
];

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'li',
  'ul',
  'ol',
  'pre',
  'table',
  'tr',
  'blockquote',
  'details',
  'summary',
  'dl',
  'dt',
  'dd',
  'figure',
  'header',
]);

const HEADING_RE = /^h([1-4])$/;

function normalizeText(s: string): string {
  return s
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** Visible text of a heading, without the "#" hash link. */
function headingText(el: HTMLElement): string {
  return normalizeText(decode(el.rawText))
    .replace(/\u200b/g, '')
    .replace(/#$/, '')
    .trim();
}

/**
 * Extract structured content from a built Docusaurus HTML page.
 * Sections are split at h1-h3; h4 stays inside its parent section.
 */
export function extractPage(html: string, contentSelector = 'article'): ExtractedPage | null {
  const root = parse(html, {
    comment: false,
    blockTextElements: { script: true, style: true, noscript: true },
  });
  const container = root.querySelector(contentSelector) ?? root.querySelector('main');
  if (!container) return null;

  const breadcrumbs = root
    .querySelectorAll('.breadcrumbs__item')
    .filter((li) => !li.querySelector('[aria-label="Home page"]'))
    .map((li) => normalizeText(decode(li.rawText)))
    .filter(Boolean);

  for (const sel of REMOVE_SELECTORS) {
    for (const el of container.querySelectorAll(sel)) el.remove();
  }

  const docTitle =
    root.querySelector('title')?.text.split('|')[0]?.trim() ?? container.querySelector('h1')?.text;
  const description = root.querySelector('meta[name="description"]')?.getAttribute('content');

  const headings: DocHeading[] = [];
  const sections: ExtractedSection[] = [];
  let current: ExtractedSection = { anchor: '', heading: '', level: 1, text: '' };
  let buf: string[] = [];

  const flush = () => {
    current.text = normalizeText(decode(buf.join('')));
    if (current.text || current.heading) sections.push(current);
    buf = [];
  };

  const walk = (node: Node) => {
    if (node.nodeType === NodeType.TEXT_NODE) {
      buf.push(node.rawText);
      return;
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.rawTagName?.toLowerCase() ?? '';
    const hm = HEADING_RE.exec(tag);
    if (hm) {
      const level = Number(hm[1]);
      const text = headingText(el);
      const id = el.getAttribute('id') ?? '';
      if (level <= 3) {
        flush();
        current = { anchor: level === 1 ? '' : id, heading: text, level, text: '' };
      } else {
        buf.push(`\n${text}\n`);
      }
      if (level >= 2 && id) headings.push({ id, text, level });
      return;
    }
    if (tag === 'br') {
      buf.push('\n');
      return;
    }
    if (tag === 'pre') {
      // Code blocks: Docusaurus renders one <span class="token-line"> per line.
      const lines = el.querySelectorAll('.token-line');
      const code = lines.length
        ? lines.map((l) => l.rawText.replace(/\n+$/, '')).join('\n')
        : el.rawText;
      buf.push(`\n\`\`\`\n${code.replace(/\n+$/, '')}\n\`\`\`\n`);
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block) buf.push('\n');
    if (tag === 'li') buf.push('- ');
    if (tag === 'td' || tag === 'th') buf.push(' | ');
    for (const child of el.childNodes) walk(child);
    if (block) buf.push('\n');
  };

  for (const child of container.childNodes) walk(child);
  flush();

  const h1 = sections.find((s) => s.level === 1 && s.heading);
  return {
    title: h1?.heading || normalizeText(decode(docTitle ?? '')) || 'Untitled',
    description: description ? decode(description) : undefined,
    breadcrumbs,
    headings,
    sections,
  };
}
