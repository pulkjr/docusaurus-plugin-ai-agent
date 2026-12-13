import React, { useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Link from '@docusaurus/Link';
import { CopyIcon } from './icons.js';
import { hostOf, safeHref } from '../../client/urls.js';
import styles from './styles.module.css';

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return textOf((node as { props: { children?: ReactNode } }).props.children);
  }
  return '';
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const code = textOf(children).replace(/\n$/, '');
  return (
    <div className={styles.codeBlock}>
      {/* Scrolls sideways inside its own box, so it must be reachable by keyboard. */}
      <pre tabIndex={0}>{children}</pre>
      <button
        type="button"
        className={styles.copyButton}
        aria-label="Copy code"
        onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        <CopyIcon /> {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function isInternal(href: string): boolean {
  if (href.startsWith('#') || (href.startsWith('/') && !href.startsWith('//'))) return true;
  try {
    return new URL(href, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  // A wide table scrolls inside its own box (keyboard-focusable), never the page.
  table: ({ children }) => (
    <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Table">
      <table>{children}</table>
    </div>
  ),
  a: ({ href: raw, children }) => {
    // Model output is untrusted (A6): http(s), anchors and site paths only.
    const href = safeHref(raw);
    if (!href) return <>{children}</>;
    if (isInternal(href)) return <Link to={href}>{children}</Link>;
    // Say where an external link goes, so a misleading link text can't hide it.
    const host = hostOf(href);
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
        {host && <span className={styles.linkHost}> ({host})</span>} ↗
      </a>
    );
  },
  // Model output is untrusted: never load remote images.
  img: ({ alt }) => <span>[image: {alt}]</span>,
};

/** Renders untrusted LLM markdown. Raw HTML is ignored (react-markdown default). */
export default function Markdown({ children }: { children: string }) {
  return (
    <div className={styles.markdown}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
