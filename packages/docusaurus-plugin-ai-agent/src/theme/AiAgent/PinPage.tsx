import React from 'react';
import { useCurrentPage } from '../../client/hooks.js';
import { incidents } from '../../client/useIncidents.js';
import { isPinned, type Incident, type PageKind } from '../../client/incident.js';
import type { DocPage } from '../../shared/types.js';
import Button from './Button.js';

export const pageKind = (page: DocPage): PageKind =>
  page.steps?.length ? 'procedure' : page.partOf?.length ? 'procedure step' : 'page';

/**
 * "Add this page to INC-…": pins the docs page on screen to the incident, so
 * it is one click away in the incident's Procedures tab and listed in the AAR.
 */
export default function PinPage({
  inc,
  compact,
  className,
}: {
  inc: Incident;
  compact?: boolean;
  /** Wrapper class; nothing is rendered off docs pages. */
  className?: string;
}) {
  const { page } = useCurrentPage();
  if (!page || inc.closedAt) return null;
  const pinned = isPinned(inc, page.url);
  const button = pinned ? (
    <Button
      variant="ghost"
      aria-pressed
      title={`“${page.title}” is in ${inc.ref}'s Procedures tab. Click to remove it.`}
      onClick={() => incidents.unpin(page.url, inc.id)}
    >
      ✓ Added to {inc.ref}
    </Button>
  ) : (
    <Button
      variant={compact ? 'ghost' : 'default'}
      aria-pressed={false}
      title={`Add “${page.title}” to ${inc.ref}'s Procedures tab, to come back to it and review it in the AAR`}
      onClick={() =>
        incidents.pin(
          {
            url: page.url,
            title: page.title,
            kind: pageKind(page),
            commit: page.commit,
            lastUpdatedAt: page.lastUpdatedAt,
          },
          inc.id,
        )
      }
    >
      Add this page to {inc.ref}
    </Button>
  );
  return className ? <div className={className}>{button}</div> : button;
}
