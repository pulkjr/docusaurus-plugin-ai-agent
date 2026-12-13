import { mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { writeIndexFiles } from '../src/node/indexer.js';

const tmp = mkdtempSync(path.join(tmpdir(), 'retention-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const data = (n: number) =>
  ({
    manifest: { pages: [{ id: 0, url: `/p${n}` }] },
    chunks: { chunks: [{ id: 0, pageId: 0, anchor: '', heading: 'h', text: `body ${n}` }] },
  }) as never;

describe('writeIndexFiles retention (dev rebuilds)', () => {
  it('keeps the newest 3 manifest/chunks sets, current included, and deletes older ones', async () => {
    const dir = path.join(tmp, 'ai-agent');
    const names: string[][] = [];
    for (let i = 0; i < 5; i++) {
      const p = await writeIndexFiles(tmp, data(i));
      names.push([p.manifest, p.chunks]);
      // Make mtimes strictly increasing whatever the file system resolution.
      for (const f of names[i]!) utimesSync(path.join(dir, f), 1000 + i, 1000 + i);
    }
    const left = readdirSync(dir).sort();
    const expected = [...names.slice(2).flat(), 'index.json'].sort();
    expect(left).toEqual(expected);
  });

  it('rewriting an identical index does not delete anything extra', async () => {
    const dir = path.join(tmp, 'ai-agent');
    const before = readdirSync(dir).length;
    await writeIndexFiles(tmp, data(4));
    expect(readdirSync(dir).length).toBe(before);
  });
});
