import { execFileSync } from 'node:child_process';

/** Which commit and moment a build came from. Not environment-specific. */
export interface BuildStamp {
  gitSha: string;
  /** ISO 8601, UTC. */
  builtAt: string;
}

type RunGit = (cwd: string) => string;

const runGit: RunGit = (cwd) =>
  execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5000,
  });

/**
 * The commit of the site being built: `GITHUB_SHA` in CI, else `git rev-parse`
 * in the site directory, else "unknown". Never throws, so a build never fails
 * because git is missing or the site is not a repository.
 */
export function gitSha(
  siteDir: string,
  env: NodeJS.ProcessEnv = process.env,
  run: RunGit = runGit,
): string {
  const fromEnv = env.GITHUB_SHA?.trim();
  if (fromEnv && /^[0-9a-f]{7,64}$/i.test(fromEnv)) return fromEnv.slice(0, 12);
  try {
    const out = run(siteDir).trim();
    return /^[0-9a-f]{7,64}$/i.test(out) ? out : 'unknown';
  } catch {
    return 'unknown';
  }
}

export function buildStamp(
  siteDir: string,
  env: NodeJS.ProcessEnv = process.env,
  run: RunGit = runGit,
  now: Date = new Date(),
): BuildStamp {
  return { gitSha: gitSha(siteDir, env, run), builtAt: now.toISOString() };
}
