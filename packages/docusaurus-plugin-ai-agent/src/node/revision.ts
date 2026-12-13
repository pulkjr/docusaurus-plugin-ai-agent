import { execFile } from 'node:child_process';

/** Runs `git log` for one file; resolves to its stdout. Replaceable in tests. */
export type RunGitLog = (cwd: string, file: string) => Promise<string>;

const runGitLog: RunGitLog = (cwd, file) =>
  new Promise((resolve, reject) => {
    execFile(
      'git',
      ['log', '-1', '--format=%h', '--', file],
      { cwd, encoding: 'utf8', timeout: 5000 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });

/**
 * Short hash of the last commit touching each file. One `git log -1` per file, at most
 * `concurrency` at a time. A file with no commit, a missing git, a shallow clone or a
 * timeout simply has no entry: the build never fails because of it.
 */
export async function lastCommits(
  siteDir: string,
  files: string[],
  run: RunGitLog = runGitLog,
  concurrency = 8,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const queue = Array.from(new Set(files));
  const worker = async () => {
    for (let f = queue.shift(); f !== undefined; f = queue.shift()) {
      try {
        const hash = (await run(siteDir, f)).trim();
        if (/^[0-9a-f]{4,40}$/i.test(hash)) out.set(f, hash);
      } catch {
        /* no git, not a repository, or a timeout: leave it out */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return out;
}
