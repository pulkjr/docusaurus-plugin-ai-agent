import React, { type ComponentProps } from 'react';
import Link from '@docusaurus/Link';
import { safeHref } from '../../client/urls.js';

/**
 * A link whose target came from a stored or imported record (plan A6). An
 * unsafe URL (javascript:, data:, //host…) renders as plain text, never a link.
 */
export default function SafeLink({ to, children, ...rest }: ComponentProps<typeof Link>) {
  const href = safeHref(to);
  if (!href) return <>{children}</>;
  return (
    <Link to={href} {...rest}>
      {children}
    </Link>
  );
}
