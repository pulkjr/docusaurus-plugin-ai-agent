/**
 * Errors from loading the docs search index (index.json and the hashed
 * manifest/chunks files). They are not LLM errors: the messages never mention
 * the model, its endpoint or CORS.
 */
export type IndexErrorKind = 'index-network' | 'index-missing' | 'index-invalid';

export class IndexLoadError extends Error {
  constructor(
    public readonly kind: IndexErrorKind,
    message: string,
    public readonly file?: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'IndexLoadError';
  }
}

/** Last path segment, for messages (the hashed names are the useful part). */
export function indexFileName(url: string): string {
  return url.split(/[?#]/)[0]?.split('/').pop() || url;
}

const RELOAD = 'Reload the page. If it keeps failing, tell the site owner.';

export function indexNetworkError(url: string, cause: unknown): IndexLoadError {
  const file = indexFileName(url);
  const why = cause instanceof Error && cause.message ? ` (${cause.message})` : '';
  return new IndexLoadError(
    'index-network',
    `Could not download the docs search index file ${file}${why}. Check your network or VPN, then reload the page.`,
    file,
  );
}

export function indexMissingError(url: string, status?: number): IndexLoadError {
  const file = indexFileName(url);
  const what =
    status === undefined
      ? 'came back as a web page instead of data'
      : `was not available (HTTP ${status})`;
  const hint =
    file === 'index.json'
      ? 'The docs search index may not be published on this site.'
      : 'The site may be mid-deploy, so wait a minute and reload the page.';
  return new IndexLoadError(
    'index-missing',
    `The docs search index file ${file} ${what}. ${hint} ${RELOAD}`,
    file,
    status,
  );
}

export function indexInvalidError(url: string, detail: string): IndexLoadError {
  const file = indexFileName(url);
  return new IndexLoadError(
    'index-invalid',
    `The docs search index file ${file} is not valid (${detail}). The site may be mid-deploy. ${RELOAD}`,
    file,
  );
}
