/**
 * A docs page shown inside the incident page's Procedures tab (same-origin
 * iframe). The parent sets `window.__aiAgentEmbed`; the framed page reads it
 * to know which incident its notes belong to, hides its own chrome, and does
 * not log page views or raise alerts a second time.
 */
export interface EmbedContext {
  incidentId: string;
}

declare global {
  interface Window {
    __aiAgentEmbed?: EmbedContext;
  }
}

/** Set on <html> inside the frame (an attribute: Docusaurus rewrites the class list). */
export const EMBED_ATTR = 'data-ai-agent-embed';

/** True inside any frame (same origin or not). */
export function inFrame(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/** The incident the framing page asked for, when framed by the Procedures tab. */
export function embedContext(): EmbedContext | undefined {
  if (!inFrame()) return undefined;
  try {
    return window.parent.__aiAgentEmbed;
  } catch {
    return undefined;
  }
}

/** Called by the Procedures tab while it shows pages for an incident. */
export function setEmbedContext(ctx: EmbedContext | undefined): void {
  if (typeof window === 'undefined') return;
  if (ctx) window.__aiAgentEmbed = ctx;
  else delete window.__aiAgentEmbed;
}
