/**
 * Focus hand-offs for controls that remove their own container (Cancel, Send now,
 * Remove, Dismiss). Without one, focus falls to <body> and a keyboard user starts over.
 */

/**
 * Moves focus to the composer of the chat view that contains `from` (the clicked control),
 * so a panel and the /chat page mounted together don't steal each other's focus.
 */
export function focusComposer(from?: Element | null): void {
  const scope = from?.closest('[data-ai-agent-chat]') ?? document;
  scope.querySelector<HTMLElement>('[data-ai-agent-composer]')?.focus();
}

/**
 * Moves focus to the page's main landmark. It is made programmatically focusable only
 * until focus leaves (the attribute is removed on the first blur).
 */
export function focusMain(): void {
  const main = document.querySelector<HTMLElement>('main');
  if (!main) return;
  if (!main.hasAttribute('tabindex')) {
    main.setAttribute('tabindex', '-1');
    main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
  }
  main.focus({ preventScroll: true });
}
