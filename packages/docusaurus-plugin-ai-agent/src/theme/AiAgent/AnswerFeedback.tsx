import React from 'react';
import { useAiConfig } from '../../client/config.js';
import { useDocsData } from '../../client/hooks.js';
import { citedUrls } from '../../client/citations.js';
import { getIndexVersion } from '../../client/diagnostics.js';
import { absoluteUrl } from '../../client/ownerEmail.js';
import { answerContext } from '../../client/problemReport.js';
import { openReport } from '../../client/reportStore.js';
import type { UiMessage } from '../../client/chats.js';
import Button from './Button.js';
import r from './report.module.css';

/**
 * "This answer was wrong" under an agent reply (plan E2). Opens the report dialog with the
 * question, the answer and the pages it cites already filled in. The page is the first cited
 * source, else the page the reader is on.
 */
export default function AnswerFeedback({
  message,
  question,
}: {
  message: UiMessage;
  question: string;
}) {
  const { feedback } = useAiConfig();
  const { data } = useDocsData();
  if (!feedback || message.pending || message.error || !message.content.trim()) return null;
  return (
    <div className={r.answerActions}>
      <Button
        variant="ghost"
        onClick={() => {
          const origin = window.location.origin;
          const cited = data ? citedUrls(data, message.content, message.tools ?? []) : [];
          openReport({
            pageUrl: cited[0] ?? window.location.pathname,
            kind: 'wrong',
            about: 'About an answer from the docs agent. Nothing is sent from this site.',
            context: answerContext({
              question,
              answer: message.content,
              sources: cited.map((u) => absoluteUrl(u, origin)),
              indexVersion: getIndexVersion(),
            }),
          });
        }}
      >
        This answer was wrong
      </Button>
    </div>
  );
}
