/**
 * Focus hand-offs for controls that remove their own container (Cancel, Send now,
 * Remove, Dismiss). Without one, focus falls to <body> and a keyboard user starts over.
 */

/** Moves focus to the chat composer, if one is mounted. */
export function focusComposer(): void {
  document.querySelector<HTMLElement>('[data-ai-agent-composer]')?.focus();
}

/** Moves focus to the page's main landmark (made programmatically focusable). */
export function focusMain(): void {
  const main = document.querySelector<HTMLElement>('main');
  if (!main) return;
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  main.focus({ preventScroll: true });
}
