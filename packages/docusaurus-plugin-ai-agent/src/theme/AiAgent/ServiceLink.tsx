import React, { type AnchorHTMLAttributes, type ReactNode } from 'react';
import { safeHref } from '../../client/urls.js';
import { ExternalLinkIcon } from './icons.js';
import styles from './envTools.module.css';

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'target' | 'rel'> & {
  url: string;
  children: ReactNode;
};

/**
 * A link to a tool in another system (plan G2/G3). It always opens in a new tab,
 * shows an external-link mark, and says so to screen readers. The URL is checked
 * with `safeHref` (http(s) only); an unsafe one renders as plain text.
 */
export default function ServiceLink({ url, children, ...rest }: Props) {
  const href = safeHref(url);
  if (!href || !/^https?:/i.test(href)) return <span className={rest.className}>{children}</span>;
  return (
    <a {...rest} href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <ExternalLinkIcon className={styles.externalMark} />
      <span className={styles.visuallyHidden}> (opens in new tab)</span>
    </a>
  );
}
