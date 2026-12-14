/**
 * "Report a problem" (plan E2). Pure: builds the report text and the way it is
 * handed over (a mail link, a tracker URL, or the clipboard). The site sends
 * nothing; every string is masked here, before it is cut, and again by
 * `mailtoHref` / `copyText` at the last step.
 */
import type { DocRevision, FeedbackTarget } from '../shared/types.js';
import { maskSecrets } from './redact.js';
import { revisionText } from './revision.js';
import { safeHref } from './urls.js';
import {
  EXCERPT,
  EXCERPT_SHORT,
  mailtoPlan,
  outputExcerpt,
  ownerRecipients,
  type Excerpt,
  type MailtoMode,
  type Recipients,
  type StepTarget,
} from './ownerEmail.js';

export type ProblemKind = 'wrong' | 'outdated' | 'missing' | 'unclear';
export const PROBLEM_KINDS: ProblemKind[] = ['wrong', 'outdated', 'missing', 'unclear'];
export const PROBLEM_KIND_LABEL: Record<ProblemKind, string> = {
  wrong: 'Wrong',
  outdated: 'Outdated',
  missing: 'Missing',
  unclear: 'Unclear',
};

/** A tracker URL stays under this many characters (browsers and servers cut far longer ones). */
export const URL_MAX = 7000;
const TITLE_MAX = 150;
const CONTEXT_MAX = 3000;
const CONTEXT_SHORT = 600;

export interface ProblemInput {
  /** Absolute link to the page, with the heading anchor when there is one. */
  pageUrl: string;
  pageTitle: string;
  /** The heading the report is about; '' or undefined for the whole page. */
  heading?: string;
  kind: ProblemKind;
  /** "What's wrong?" */
  text: string;
  /** Output the reader saw (optional). */
  output?: string;
  reporter: string;
  revision?: DocRevision;
  sourcePath?: string;
  /** Link to edit the source; only a safe http(s) link is used. */
  editUrl?: string;
  /** Extra block, e.g. the answer a reader flagged (see `answerContext`). */
  context?: string;
  /** Output and context size; default `EXCERPT`. */
  excerpt?: Excerpt;
}

export interface ProblemReport {
  title: string;
  body: string;
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}… (truncated)` : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The report as a title and a plain-text body. Secrets are masked before anything is cut. */
export function buildProblemReport(i: ProblemInput): ProblemReport {
  const heading = oneLine(maskSecrets(i.heading ?? ''));
  const where = heading && heading !== i.pageTitle ? `${i.pageTitle} - ${heading}` : i.pageTitle;
  const title = clip(
    oneLine(maskSecrets(`Docs ${PROBLEM_KIND_LABEL[i.kind].toLowerCase()}: ${where}`)),
    TITLE_MAX,
  );
  const short = i.excerpt === EXCERPT_SHORT;
  const rev = revisionText(i.revision);
  const edit = safeHref(i.editUrl);
  const lines = [
    `Problem report: ${PROBLEM_KIND_LABEL[i.kind]}`,
    `Page: ${i.pageTitle}`,
    ...(heading ? [`Section: ${heading}`] : []),
    `Link: ${i.pageUrl}`,
    ...(i.sourcePath ? [`Source file: ${i.sourcePath}`] : []),
    ...(edit && /^https?:/i.test(edit) ? [`Edit: ${edit}`] : []),
    ...(rev ? [`Revision: ${rev}`] : []),
    `Reporter: ${oneLine(i.reporter) || '(not set)'}`,
    '',
    "What's wrong:",
    maskSecrets(i.text).trim(),
  ];
  if (i.output?.trim())
    lines.push('', 'Output seen:', outputExcerpt(i.output, i.excerpt ?? EXCERPT));
  if (i.context?.trim())
    lines.push('', clip(maskSecrets(i.context).trim(), short ? CONTEXT_SHORT : CONTEXT_MAX));
  return { title, body: lines.join('\n').trim() + '\n' };
}

/** The block pre-filled for "This answer was wrong": question, answer, sources, index version. */
export function answerContext(a: {
  question: string;
  answer: string;
  /** Absolute links to the pages the answer rests on. */
  sources: string[];
  indexVersion?: string | null;
}): string {
  const lines = [
    'The question:',
    clip(maskSecrets(a.question).trim(), 500),
    '',
    'The answer:',
    clip(maskSecrets(a.answer).trim(), 1500),
    '',
    'Sources:',
    ...(a.sources.length ? a.sources.map((s) => `- ${s}`) : ['- (none cited)']),
  ];
  if (a.indexVersion) lines.push('', `Index version: ${a.indexVersion}`);
  return lines.join('\n');
}

/** Who gets a `mailto` report: the target's address, else the owner of the doc holding the text. */
export function reportRecipients(
  target: FeedbackTarget,
  step: StepTarget | undefined,
  pageTitle: string,
  docsOwner?: string,
): Recipients {
  if (target.kind === 'mailto' && target.to) {
    return { emails: [target.to], named: [], notice: '' };
  }
  const site = (docsOwner ?? '')
    .split(/[,;\s]+/)
    .map((o) => o.trim())
    .filter(Boolean);
  return ownerRecipients([step], site.length ? site : undefined, pageTitle);
}

const VAR = /\{(title|body|page|kind)\}/g;

/** Fills `{title}`, `{body}`, `{page}` and `{kind}`, each URL-encoded; anything else is left as is. */
export function expandTemplate(
  template: string,
  v: { title: string; body: string; page: string; kind: string },
): string {
  return template.replace(VAR, (_m, k: 'title' | 'body' | 'page' | 'kind') =>
    encodeURIComponent(v[k]),
  );
}

const MARK = '\n… (truncated; the full report was copied)';

/**
 * The tracker URL for a report, at most `max` characters: a longer body is cut (and `truncated`
 * is set: the caller copies the full report). `href` is null when the result is not a safe
 * http(s) link, so nothing but a web link is ever opened.
 */
export function urlPlan(
  template: string,
  report: ProblemReport,
  page: string,
  kind: ProblemKind,
  max = URL_MAX,
): { href: string | null; truncated: boolean } {
  const build = (body: string) =>
    expandTemplate(template, { title: report.title, body, page, kind });
  const full = build(report.body);
  if (full.length <= max) return { href: safeHref(full), truncated: false };
  const cut = (n: number) => {
    // Never end on half of a surrogate pair.
    const c = report.body.charCodeAt(n - 1);
    return report.body.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 1 : n) + MARK;
  };
  let lo = 0;
  let hi = report.body.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (build(cut(mid)).length <= max) lo = mid;
    else hi = mid - 1;
  }
  return { href: safeHref(build(cut(lo))), truncated: true };
}

export type Delivery =
  | { kind: 'mailto'; href: string; mode: MailtoMode; copy?: string }
  | { kind: 'url'; href: string; truncated: boolean; copy?: string }
  | { kind: 'copy'; notice: string };

/**
 * How a report is handed over. `mailto` needs an address; `url` needs a safe web link. Otherwise
 * the reader is told why and left with "Copy report": nothing is dropped silently.
 */
export function deliveryPlan(args: {
  target: FeedbackTarget;
  recipients: Recipients;
  report: ProblemReport;
  /** The same report with short output/context, for a long mail link. */
  compact?: ProblemReport;
  page: string;
  kind: ProblemKind;
}): Delivery {
  const { target, report } = args;
  if (target.kind === 'url') {
    const plan = urlPlan(target.template, report, args.page, args.kind);
    if (!plan.href) {
      return {
        kind: 'copy',
        notice:
          'The report link in the site settings is not a valid web address. Copy the report instead.',
      };
    }
    return {
      kind: 'url',
      href: plan.href,
      truncated: plan.truncated,
      ...(plan.truncated ? { copy: report.body } : {}),
    };
  }
  if (!args.recipients.emails.length) {
    return {
      kind: 'copy',
      notice: args.recipients.notice.replace(
        /The message is kept: add an address, or copy it instead\./,
        'Copy the report and send it yourself.',
      ),
    };
  }
  const draft = { subject: report.title, body: report.body };
  const compact = args.compact && { subject: args.compact.title, body: args.compact.body };
  return { kind: 'mailto', ...mailtoPlan(args.recipients.emails, draft, compact) };
}
