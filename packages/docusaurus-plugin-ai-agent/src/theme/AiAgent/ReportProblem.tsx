import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { useCurrentPage } from '../../client/hooks.js';
import { inFrame } from '../../client/embed.js';
import { openReport } from '../../client/reportStore.js';
import Button from './Button.js';
import r from './report.module.css';

const HOST_ATTR = 'data-ai-agent-report';

/**
 * "Report a problem" at the end of every docs article (plan E2). One button for the page, with
 * the section picked in the dialog: nothing is added beside the headings or the commands, so the
 * first command block stays where it was on a phone. It needs no run or incident. The button is
 * placed into the article's DOM (before the doc footer) because the docs layout is not swizzled.
 */
export default function ReportProblem(): React.JSX.Element | null {
  const { feedback } = useAiConfig();
  const { pathname } = useLocation();
  const { page } = useCurrentPage();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const on = Boolean(feedback && page && !inFrame());

  useEffect(() => {
    if (!on) {
      setHost(null);
      return;
    }
    let mine: HTMLElement | null = null;
    const mount = () => {
      if (mine?.isConnected) return;
      const article = document.querySelector('.theme-doc-markdown')?.closest('article');
      if (!article) return;
      for (const old of Array.from(article.querySelectorAll(`[${HOST_ATTR}]`))) old.remove();
      mine = document.createElement('div');
      mine.setAttribute(HOST_ATTR, '');
      const footer = article.querySelector('.theme-doc-footer');
      if (footer) footer.before(mine);
      else article.append(mine);
      setHost(mine);
    };
    mount();
    const obs = new MutationObserver(mount);
    obs.observe(document.querySelector('main') ?? document.body, {
      childList: true,
      subtree: true,
    });
    return () => {
      obs.disconnect();
      mine?.remove();
      setHost(null);
    };
  }, [on, pathname]);

  if (!on || !host || !page) return null;
  return createPortal(
    <div className={r.pageRow}>
      <Button
        variant="ghost"
        title="Say that this page is wrong, outdated, missing something or unclear"
        onClick={() => {
          let id = window.location.hash.slice(1);
          try {
            id = decodeURIComponent(id);
          } catch {
            /* a malformed hash: use it as written */
          }
          openReport({
            pageUrl: page.url,
            ...(id && page.headings.some((h) => h.id === id) ? { headingId: id } : {}),
          });
        }}
      >
        Report a problem
      </Button>
    </div>,
    host,
  );
}
