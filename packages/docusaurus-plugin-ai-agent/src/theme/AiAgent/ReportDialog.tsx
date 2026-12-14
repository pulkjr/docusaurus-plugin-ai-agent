import React, { useEffect, useId, useRef, useState } from 'react';
import { useAiConfig } from '../../client/config.js';
import { useDocsData } from '../../client/hooks.js';
import { findPage } from '../../client/data.js';
import { useIncidents } from '../../client/useIncidents.js';
import { copyText } from '../../client/outbound.js';
import { revisionOf, revisionText } from '../../client/revision.js';
import { maskSecrets } from '../../client/redact.js';
import { sameSitePath } from '../../client/urls.js';
import { absoluteUrl, EXCERPT_SHORT, resolveStepTarget } from '../../client/ownerEmail.js';
import {
  PROBLEM_KINDS,
  PROBLEM_KIND_LABEL,
  buildProblemReport,
  deliveryPlan,
  reportRecipients,
  type ProblemKind,
} from '../../client/problemReport.js';
import { closeReport, useReportState, type ReportRequest } from '../../client/reportStore.js';
import Button, { buttonClass } from './Button.js';
import SecretWarning from './SecretWarning.js';
import styles from './styles.module.css';
import r from './report.module.css';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/**
 * "Report a problem" and "This answer was wrong" (plan E2). One native modal dialog, opened
 * through the report store: the page behind is inert, Tab stays inside, Esc closes and focus
 * goes back to whatever opened it. Mounted once, in the theme Root.
 */
export default function ReportDialog() {
  const { request, notice } = useReportState();
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (request && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
      // The form is already inside the (closed) dialog: focus its main field once it is shown.
      d.querySelector<HTMLElement>('[data-report-first]')?.focus();
    } else if (!request && d.open) {
      d.close();
      const o = opener.current as HTMLElement | null;
      opener.current = null;
      if (o?.isConnected && typeof o.focus === 'function') o.focus();
    }
  }, [request]);

  return (
    <>
      <div role="status" className={r.visuallyHidden}>
        {notice}
      </div>
      <dialog
        ref={ref}
        className={`${styles.modal} ${r.dialog}`}
        aria-labelledby={titleId}
        data-ai-agent-report-dialog
        onCancel={(e) => {
          e.preventDefault();
          closeReport();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE));
          const first = items[0];
          const last = items[items.length - 1];
          if (!first || !last) return;
          const at = document.activeElement;
          if (e.shiftKey && at === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && at === last) {
            e.preventDefault();
            first.focus();
          }
        }}
      >
        {request && <ReportForm request={request} titleId={titleId} />}
      </dialog>
    </>
  );
}

function ReportForm({ request, titleId }: { request: ReportRequest; titleId: string }) {
  const { feedback, docsOwner } = useAiConfig();
  const target = feedback?.target;
  const { data } = useDocsData();
  const { actor } = useIncidents();
  const isAnswer = request.context !== undefined;
  const [kind, setKind] = useState<ProblemKind>(request.kind ?? 'wrong');
  const [headingId, setHeadingId] = useState(request.headingId ?? '');
  const [text, setText] = useState('');
  const [output, setOutput] = useState('');
  const [reporter, setReporter] = useState(actor);
  const [context, setContext] = useState(request.context ?? '');
  const [invalid, setInvalid] = useState(false);
  const [status, setStatus] = useState('');
  const textRef = useRef<HTMLTextAreaElement>(null);
  const errId = useId();

  const page = data ? findPage(data, request.pageUrl) : undefined;
  const headings = (page?.headings ?? []).filter((h) => h.level === 2 || h.level === 3);
  const heading = headings.find((h) => h.id === headingId);
  const origin = typeof window === 'undefined' ? undefined : window.location.origin;
  const sitePath = sameSitePath(request.pageUrl) ?? request.pageUrl;
  const anchorId = heading?.id;
  const step =
    data && page
      ? resolveStepTarget(
          {
            pageUrl: page.url,
            pageTitle: page.title,
            anchor: anchorId ? { headingId: anchorId } : {},
          },
          (u) => findPage(data, u),
          origin,
        )
      : undefined;
  const path = `${sitePath}${anchorId ? `#${anchorId}` : ''}`;
  const link = step?.url ?? (origin ? absoluteUrl(path, origin) : path);
  const pageTitle = page?.title ?? request.pageUrl;

  const input = {
    pageUrl: link,
    pageTitle,
    heading: heading?.text,
    kind,
    text,
    output,
    reporter,
    revision: step?.revision ?? revisionOf(page),
    sourcePath: step?.sourcePath ?? page?.sourcePath,
    editUrl: step?.editUrl ?? page?.editUrl,
    context,
  };
  const report = buildProblemReport(input);
  const compact = buildProblemReport({ ...input, excerpt: EXCERPT_SHORT });
  const plan = target
    ? deliveryPlan({
        target,
        recipients: reportRecipients(target, step, pageTitle, docsOwner),
        report,
        compact,
        page: link,
        kind,
      })
    : { kind: 'copy' as const, notice: 'Reporting is not set up for this site. Copy the report.' };

  const needText = () => {
    if (text.trim()) return false;
    setInvalid(true);
    textRef.current?.focus();
    return true;
  };
  const done = (what: string) => setTimeout(() => closeReport(what), 0);
  const copy = async (body: string, then?: string) => {
    try {
      if (!(await copyText(`${report.title}\n\n${body}`))) throw new Error('no clipboard');
      setStatus('Report copied.');
      if (then) done(then);
    } catch {
      setStatus('Could not copy; select the text and copy it yourself.');
    }
  };

  return (
    <form className={r.form} onSubmit={(e) => e.preventDefault()} noValidate>
      <h2 id={titleId} className={r.title}>
        {isAnswer ? 'This answer was wrong' : 'Report a problem'}
      </h2>
      <p className={r.muted}>
        {request.about ??
          'Nothing is sent from this site: the report opens in your mail app or tracker.'}
      </p>
      <fieldset className={r.kinds}>
        <legend>What kind of problem?</legend>
        {PROBLEM_KINDS.map((k) => (
          <label key={k} className={r.kind}>
            <input
              type="radio"
              name="problem-kind"
              checked={kind === k}
              onChange={() => setKind(k)}
            />
            {PROBLEM_KIND_LABEL[k]}
          </label>
        ))}
      </fieldset>
      <dl className={r.facts}>
        <dt>Page</dt>
        <dd>{pageTitle}</dd>
        <dt>Anchor</dt>
        <dd>
          <code>{path}</code>
        </dd>
        {revisionText(input.revision) && (
          <>
            <dt>Revision</dt>
            <dd>{revisionText(input.revision)}</dd>
          </>
        )}
      </dl>
      {!isAnswer && headings.length > 0 && (
        <label className={r.field}>
          Section
          <select
            className={r.text}
            value={headingId}
            onChange={(e) => setHeadingId(e.target.value)}
          >
            <option value="">Whole page</option>
            {headings.map((h) => (
              <option key={h.id} value={h.id}>
                {h.level === 3 ? '  ' : ''}
                {h.text}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className={r.field}>
        What&apos;s wrong? (required)
        <textarea
          ref={textRef}
          data-report-first
          className={r.text}
          rows={4}
          value={text}
          aria-required="true"
          aria-invalid={invalid && !text.trim() ? true : undefined}
          aria-describedby={invalid && !text.trim() ? errId : undefined}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {invalid && !text.trim() && (
        <p id={errId} className={r.error} role="alert">
          Say what is wrong before you send the report.
        </p>
      )}
      <label className={r.field}>
        Output you saw (optional)
        <textarea
          className={r.text}
          data-mono
          rows={4}
          value={output}
          onChange={(e) => setOutput(e.target.value)}
        />
      </label>
      <SecretWarning
        text={output}
        where="The report is masked before it leaves your browser."
        onMask={() => setOutput(maskSecrets(output))}
      />
      {isAnswer && (
        <label className={r.field}>
          The answer you got (sent with the report)
          <textarea
            className={r.text}
            data-mono
            rows={7}
            value={context}
            onChange={(e) => setContext(e.target.value)}
          />
        </label>
      )}
      <label className={r.field}>
        Your name
        <input
          className={r.text}
          value={reporter}
          placeholder="Who is reporting"
          onChange={(e) => setReporter(e.target.value)}
        />
      </label>
      {plan.kind === 'copy' && <p className={r.warn}>{plan.notice}</p>}
      <div className={r.actions}>
        {plan.kind === 'mailto' || plan.kind === 'url' ? (
          <a
            className={buttonClass('primary')}
            href={plan.href}
            {...(plan.kind === 'url' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            onClick={(e) => {
              if (needText()) {
                e.preventDefault();
                return;
              }
              if (plan.copy) void copyText(`${report.title}\n\n${plan.copy}`);
              done(
                plan.kind === 'url'
                  ? 'Report opened in your tracker.'
                  : 'Report opened in your mail app.',
              );
            }}
          >
            {plan.kind === 'url' ? 'Open in tracker' : 'Open in mail app'}
          </a>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              if (!needText()) void copy(report.body, 'Report copied.');
            }}
          >
            Copy report
          </Button>
        )}
        {(plan.kind === 'mailto' || plan.kind === 'url') && (
          <Button
            onClick={() => {
              if (!needText()) void copy(report.body);
            }}
          >
            Copy report
          </Button>
        )}
        <Button variant="ghost" onClick={() => closeReport()}>
          Cancel
        </Button>
      </div>
      {plan.kind === 'mailto' && plan.mode === 'short' && (
        <p className={r.muted}>
          The report is long for a mail link, so the mail app gets shorter excerpts and the full
          report is copied: paste it in if you need all of it.
        </p>
      )}
      {plan.kind === 'mailto' && plan.mode === 'copy' && (
        <p className={r.muted}>
          The report is too long for a mail link: “Open in mail app” fills in the subject and copies
          the report, paste it in.
        </p>
      )}
      {plan.kind === 'url' && plan.truncated && (
        <p className={r.muted}>
          The report is long for a link, so the tracker gets a shortened text and the full report is
          copied: paste it in if you need all of it.
        </p>
      )}
      <p className={r.muted} aria-live="polite">
        {status}
      </p>
    </form>
  );
}
