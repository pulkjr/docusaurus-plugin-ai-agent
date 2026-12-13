import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractPage } from '../src/node/html.js';
import { chunkSections } from '../src/node/chunk.js';

const html = readFileSync(new URL('./fixtures/page.html', import.meta.url), 'utf8');

describe('extractPage', () => {
  const page = extractPage(html)!;

  it('extracts title, description and breadcrumbs', () => {
    expect(page.title).toBe('Restart vCenter services');
    expect(page.description).toBe('Restart & verify');
    expect(page.breadcrumbs).toEqual(['Runbooks', 'Restart']);
  });

  it('splits sections at h1-h3 with anchors and keeps h4 inline', () => {
    expect(page.sections.map((s) => [s.anchor, s.heading])).toEqual([
      ['', 'Restart vCenter services'],
      ['check-status', 'Check status'],
      ['sub', 'Sub step'],
    ]);
    expect(page.headings.map((h) => h.id)).toEqual(['check-status', 'sub', 'deep']);
    expect(page.sections[2]!.text).toContain('Deep');
    expect(page.sections[2]!.text).toContain('deep text');
  });

  it('keeps code blocks line-by-line, decoded, without UI chrome', () => {
    const text = page.sections[1]!.text;
    expect(text).toContain('```\nservice-control --status --all\necho "done" && exit\n```');
    expect(text).not.toContain('copy');
    expect(text).not.toContain('#');
    const all = page.sections.map((s) => s.text).join('\n');
    expect(all).not.toMatch(/Edit this page|Next|NAV|var x/);
  });

  it('returns null when no content container exists', () => {
    expect(extractPage('<html><body><div>x</div></body></html>')).toBeNull();
  });
});

describe('chunkSections', () => {
  it('splits long sections on paragraph boundaries and never inside code', () => {
    const code = '```\n' + 'x'.repeat(300) + '\n```';
    const text = ['para one '.repeat(20), code, 'para two '.repeat(20)].join('\n\n');
    const chunks = chunkSections([{ anchor: 'a', heading: 'A', level: 2, text }], 250);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.anchor === 'a' && c.heading === 'A')).toBe(true);
    expect(chunks.some((c) => c.text === code)).toBe(true);
  });

  it('keeps heading-only sections', () => {
    expect(chunkSections([{ anchor: 'h', heading: 'Only', level: 2, text: '' }], 100)).toEqual([
      { anchor: 'h', heading: 'Only', text: '' },
    ]);
  });
});
