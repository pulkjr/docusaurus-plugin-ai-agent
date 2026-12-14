import { execFile } from 'node:child_process';
import path from 'node:path';

/** Runs `git <args>` in `cwd`; resolves to its stdout. Replaceable in tests. */
export type RunGit = (cwd: string, args: string[]) => Promise<string>;

const runGit: RunGit = (cwd, args) =>
  new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });

export interface CommitLookup {
  /** File (as given, relative to the site) → short hash of the last commit that touched it. */
  commits: Map<string, string>;
  /** The repository is a shallow clone: every file would get HEAD, so no commit is recorded. */
  shallow: boolean;
}

/** Said in the build summary when `shallow` is true. */
export const SHALLOW_NOTE =
  'commit not recorded: shallow clone (use a full clone, e.g. actions/checkout fetch-depth: 0)';

const MARK = '\u0001';

/** The shortest list of directories that contain every file (nested ones are dropped). */
function dirsOf(files: string[]): string[] {
  const dirs = Array.from(new Set(files.map((f) => path.posix.dirname(f.replace(/\\/g, '/')))));
  return dirs.filter((d) => !dirs.some((o) => o !== d && (o === '.' || d.startsWith(`${o}/`))));
}

/**
 * Parses `git log --format=<MARK>%h --name-only` (newest first): the first hash seen for a
 * file is its last commit.
 */
export function parseLastCommits(out: string): Map<string, string> {
  const map = new Map<string, string>();
  let hash = '';
  for (const raw of out.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith(MARK)) {
      const h = line.slice(1).trim();
      hash = /^[0-9a-f]{4,40}$/i.test(h) ? h : '';
    } else if (line && hash && !map.has(line)) map.set(line, hash);
  }
  return map;
}

/**
 * Short hash of the last commit touching each file, from one `git log --name-only` pass over
 * the docs folders. A shallow clone records nothing (every file would get HEAD, which changes
 * with each commit and so would change the index version on every build). A file with no
 * commit, a missing git or a timeout simply has no entry: the build never fails because of it.
 */
export async function lastCommits(
  siteDir: string,
  files: string[],
  run: RunGit = runGit,
): Promise<CommitLookup> {
  const none: CommitLookup = { commits: new Map(), shallow: false };
  const unique = Array.from(new Set(files));
  if (!unique.length) return none;
  try {
    if ((await run(siteDir, ['rev-parse', '--is-shallow-repository'])).trim() === 'true')
      return { commits: new Map(), shallow: true };
    const out = await run(siteDir, [
      '-c',
      'core.quotePath=false',
      'log',
      '--relative',
      '--no-renames',
      `--format=${MARK}%h`,
      '--name-only',
      '--',
      ...dirsOf(unique),
    ]);
    const all = parseLastCommits(out);
    const commits = new Map<string, string>();
    for (const f of unique) {
      const h = all.get(f.replace(/\\/g, '/'));
      if (h) commits.set(f, h);
    }
    return { commits, shallow: false };
  } catch {
    return none; // no git, not a repository, or a timeout
  }
}
