/**
 * Guards the UI standard: plugin CSS takes type, colour and shape only from
 * the --ai-agent-* tokens in src/client/styles.css (which derive from Infima),
 * so every surface stays on one scale and follows the host's light/dark theme.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', 'src');
const TOKENS = join(SRC, 'client', 'styles.css');

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? cssFiles(join(dir, d.name))
      : d.name.endsWith('.module.css')
        ? [join(dir, d.name)]
        : [],
  );
}

/** Comments out, and print-only blocks out (paper has its own sizes). */
function screenCss(css: string): string {
  let s = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let at = s.search(/@media\s+print\b/); at !== -1; at = s.search(/@media\s+print\b/)) {
    let i = s.indexOf('{', at) + 1;
    for (let depth = 1; depth > 0 && i < s.length; i++) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth--;
    }
    s = s.slice(0, at) + s.slice(i);
  }
  return s;
}

type Decl = { file: string; line: number; prop: string; value: string };

function declarations(file: string): Decl[] {
  const raw = readFileSync(file, 'utf8');
  const css = screenCss(raw);
  const out: Decl[] = [];
  for (const m of css.matchAll(/(?<=[{;\s])([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    // Line numbers are approximate once print blocks are cut; the value is what matters.
    const line = raw.slice(0, raw.indexOf(m[0])).split('\n').length;
    out.push({
      file: relative(SRC, file),
      line,
      prop: m[1],
      value: m[2].trim().replace(/\s+/g, ' '),
    });
  }
  return out;
}

const files = cssFiles(join(SRC, 'theme'));
const all = files.flatMap(declarations);
const fmt = (d: Decl) => `${d.file}:${d.line} ${d.prop}: ${d.value}`;

describe('design tokens', () => {
  it('finds the plugin CSS', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('font sizes and weights come from tokens', () => {
    const bad = all.filter(
      (d) =>
        (d.prop === 'font-size' || d.prop === 'font-weight') &&
        !/^(var\(--ai-agent-[a-z-]+\)|inherit)$/.test(d.value),
    );
    expect(bad.map(fmt)).toEqual([]);
  });

  it('colours are tokens or host variables, never literals', () => {
    const bad = all.filter((d) => /#[0-9a-f]{3,8}\b|\b(rgb|rgba|hsl|hsla)\(/i.test(d.value));
    expect(bad.map(fmt)).toEqual([]);
  });

  it('corner radii come from tokens (circles may use 50%)', () => {
    const bad = all.filter(
      (d) =>
        d.prop.endsWith('radius') &&
        !/^(var\(--ai-agent-radius-[a-z]+\)|0|50%|inherit)( (var\(--ai-agent-radius-[a-z]+\)|0))*$/.test(
          d.value,
        ),
    );
    expect(bad.map(fmt)).toEqual([]);
  });

  it('every --ai-agent-* token used is defined', () => {
    const defined = new Set(
      [...readFileSync(TOKENS, 'utf8').matchAll(/(--ai-agent-[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    );
    const used = all.flatMap((d) =>
      [...d.value.matchAll(/var\((--ai-agent-[a-z0-9-]+)/g)].map((m) => ({ d, token: m[1] })),
    );
    const missing = used.filter((u) => !defined.has(u.token)).map((u) => fmt(u.d));
    expect(missing).toEqual([]);
  });
});
