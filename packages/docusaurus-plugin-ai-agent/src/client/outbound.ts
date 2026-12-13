/**
 * Every way text leaves the browser as a file or the clipboard goes through
 * here, so it is masked the same way (plan A1). LLM requests are masked in
 * `streamChat`, mailto links in `mailtoHref`.
 */
import { maskDeep, maskSecrets } from './redact.js';

function save(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads text (Markdown, plain text) with secrets masked. */
export function downloadText(name: string, text: string, type = 'text/plain') {
  save(name, maskSecrets(text), type);
}

/** Downloads JSON with every string value masked; the structure is untouched. */
export function downloadJson(name: string, data: unknown) {
  save(name, JSON.stringify(maskDeep(data), null, 2), 'application/json');
}

/** Copies text with secrets masked. Resolves false if the clipboard is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return false;
  await navigator.clipboard.writeText(maskSecrets(text));
  return true;
}
