import React, { useEffect, useRef, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import { incidents } from '../../client/useIncidents.js';
import { streamChat } from '../../client/llm/chatClient.js';
import { toApiError, type ApiError } from '../../client/llm/errors.js';
import { parseWorkItemId } from '../../client/worklog.js';
import {
  addAction,
  liveActions,
  METRIC_LABEL,
  metrics,
  removeAction,
  setReview,
  commitReviewDraft,
  signOffReview,
  signoffNeedsOverride,
  isUnknownName,
  withdrawSignoff,
  MIN_OVERRIDE_REASON,
  updateAction,
  utcStamp,
  type ActionItem,
  type CheckWhere,
  type ClosureKind,
  type Incident,
  type Metrics,
  type Priority,
} from '../../client/incident.js';
import {
  draftMessages,
  incidentExport,
  reportFileName,
  metricValue,
  reportMarkdown,
  suggestedActions,
} from '../../client/incidentReport.js';
import Button from '../AiAgent/Button.js';
import Markdown from '../AiAgent/Markdown.js';
import { DownloadIcon, CopyIcon } from '../AiAgent/icons.js';
import { download } from './util.js';
import { copyText, downloadJson } from '../../client/outbound.js';
import { markIncidentExported } from '../../client/durability.js';
import CloseOut from './CloseOut.js';
import Procedures from './ProceduresUsed.js';
import styles from './styles.module.css';

const PRIORITIES: Priority[] = ['P1', 'P2', 'P3'];

function MetricsTable({ inc }: { inc: Incident }) {
  const m = metrics(inc);
  return (
    <dl className={styles.metrics}>
      {(Object.keys(METRIC_LABEL) as (keyof Metrics)[]).map((k) => (
        <div key={k}>
          <dt>{METRIC_LABEL[k]}</dt>
          <dd>{metricValue(m, k, '—')}</dd>
        </div>
      ))}
    </dl>
  );
}

function Draft({ inc, actor }: { inc: Incident; actor: string }) {
  const config = useAiConfig();
  const { apiKey, model, openKeyModal } = useAgent();
  const [text, setText] = useState(inc.review.draft);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [preview, setPreview] = useState(Boolean(inc.review.draft));
  const abort = useRef<AbortController | null>(null);
  const focused = useRef(false);
  const closed = Boolean(inc.closedAt);
  const [reason, setReason] = useState('');
  const needsOverride = signoffNeedsOverride(inc.review, actor);

  useEffect(() => {
    if (!focused.current && !streaming) setText(inc.review.draft);
  }, [inc.review.draft, streaming]);
  useEffect(() => () => abort.current?.abort(), []);

  const canAi = config.aiEnabled && config.incident.aiDraft && Boolean(config.endpoint);

  const draft = async () => {
    setConfirmReplace(false);
    if (!apiKey || !config.endpoint) {
      openKeyModal();
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    setStreaming(true);
    setPreview(true);
    setError(null);
    let out = '';
    setText('');
    try {
      await streamChat({
        conn: { endpoint: config.endpoint, apiKey, keyLockedMatcher: config.keyLockedMatcher },
        model,
        messages: draftMessages(inc, config.systemPromptExtra),
        signal: controller.signal,
        onText: (d) => {
          out += d;
          setText(out);
        },
      });
      incidents.update(inc.id, (i) => commitReviewDraft(i, out, actor, Date.now(), model));
    } catch (err) {
      const e = toApiError(err);
      if (e.kind !== 'aborted') setError(e);
      setText(inc.review.draft);
    } finally {
      setStreaming(false);
      abort.current = null;
    }
  };

  const commit = () => {
    focused.current = false;
    if (text !== inc.review.draft)
      incidents.update(inc.id, (i) => commitReviewDraft(i, text, actor));
  };

  const suggestions = suggestedActions(inc.review.draft).filter(
    (s) => !liveActions(inc).some((a) => a.text === s.text),
  );

  return (
    <section className={styles.section} aria-labelledby="aar-draft">
      <div className={styles.timelineHead}>
        <h2 id="aar-draft" className={styles.h2}>
          Analysis
        </h2>
        {canAi && !closed && (
          <>
            {streaming ? (
              <Button onClick={() => abort.current?.abort()}>Stop</Button>
            ) : inc.review.draft.trim() && !confirmReplace ? (
              <Button variant="ghost" onClick={() => setConfirmReplace(true)}>
                Redraft with AI
              </Button>
            ) : confirmReplace ? (
              <>
                <span className={styles.muted}>
                  Replace the current text, including your edits?
                </span>
                <Button variant="danger" onClick={() => void draft()}>
                  Replace
                </Button>
                <Button variant="ghost" onClick={() => setConfirmReplace(false)}>
                  Keep
                </Button>
              </>
            ) : (
              <Button variant="primary" onClick={() => void draft()}>
                Draft with AI
              </Button>
            )}
          </>
        )}
        <span className={styles.spacer} />
        {text.trim() && !streaming && (
          <Button variant="ghost" onClick={() => setPreview((p) => !p)}>
            {preview ? 'Edit' : 'Preview'}
          </Button>
        )}
      </div>
      <p className={styles.muted}>
        Times, metrics, the timeline, roles and actions are filled in from the record. This part is
        the narrative: summary, impact, root cause (5 whys), contributing factors, what went well
        and where there was friction.
        {canAi &&
          ' The AI drafts it only from the record and marks gaps as TBD; read it, fix it, then sign it off.'}
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error.kind === 'keyLocked' ? (
            <>
              Your API key is locked. Unlock it on the proxy
              {config.apiKeyUnlockUrl && (
                <>
                  {' '}
                  (
                  <a href={config.apiKeyUnlockUrl} target="_blank" rel="noreferrer">
                    unlock page
                  </a>
                  )
                </>
              )}
              , then try again: the same key keeps working.
            </>
          ) : (
            `Drafting failed: ${error.message}`
          )}
        </p>
      )}
      {preview && text.trim() ? (
        <div className={styles.draftPreview} aria-busy={streaming}>
          <Markdown>{text}</Markdown>
        </div>
      ) : (
        <textarea
          className={`${styles.input} ${styles.draftEditor}`}
          value={text}
          readOnly={streaming || closed}
          onFocus={() => (focused.current = true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          rows={18}
          aria-label="After-action report analysis (markdown)"
          placeholder={
            '## Executive summary\n\n## Business and customer impact\n\n## Root cause\n\n## Contributing factors\n\n## What went well\n\n## Where we had friction\n\n## Suggested follow-up actions\n\n## Open questions'
          }
        />
      )}
      {inc.review.draftedAt && (
        <p className={styles.muted}>
          AI draft from {inc.review.draftModel ?? 'the model'} at {utcStamp(inc.review.draftedAt)}.
        </p>
      )}
      {!streaming && inc.review.draft.trim() && (
        <div className={styles.signoff}>
          {inc.review.reviewedAt ? (
            <>
              <span>
                Reviewed by <strong>{inc.review.reviewedBy}</strong> at{' '}
                {utcStamp(inc.review.reviewedAt)}.
              </span>
              {!closed && (
                <Button
                  variant="ghost"
                  onClick={() => incidents.update(inc.id, (i) => withdrawSignoff(i, actor))}
                >
                  Withdraw sign-off
                </Button>
              )}
            </>
          ) : (
            <>
              <span className={styles.muted}>
                Not reviewed yet. Editing the text clears a sign-off.
              </span>
              {needsOverride && (
                <div className={styles.overrideBox}>
                  <p className={styles.muted} id="signoff-why">
                    You drafted or last edited this review. A separate reviewer is expected; give a
                    reason to sign off yourself. Names are as typed, not verified.
                    {isUnknownName(actor) || isUnknownName(inc.review.draftedBy)
                      ? ' A name is missing here, so separation cannot be shown.'
                      : ''}
                  </p>
                  <label className={styles.field}>
                    Reason for signing off this review yourself
                    <textarea
                      className={styles.input}
                      rows={2}
                      value={reason}
                      maxLength={500}
                      aria-describedby="signoff-why signoff-count"
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <span className={styles.muted} id="signoff-count">
                    {reason.trim().length} of at least {MIN_OVERRIDE_REASON} characters.
                  </span>
                </div>
              )}
              <Button
                disabled={closed || (needsOverride && reason.trim().length < MIN_OVERRIDE_REASON)}
                onClick={() => {
                  incidents.update(inc.id, (i) => signOffReview(i, actor, reason));
                  setReason('');
                }}
              >
                I reviewed this, sign off as {actor.trim() || '(not set)'}
              </Button>
            </>
          )}
        </div>
      )}
      {suggestions.length > 0 && !closed && (
        <div className={styles.callout}>
          The draft suggests {suggestions.length} follow-up{' '}
          {suggestions.length === 1 ? 'action' : 'actions'}.{' '}
          <Button
            onClick={() =>
              incidents.update(inc.id, (i) => suggestions.reduce((acc, s) => addAction(acc, s), i))
            }
          >
            Add them as tracked actions
          </Button>
        </div>
      )}
    </section>
  );
}

function ActionRow({ inc, a }: { inc: Incident; a: ActionItem }) {
  const closed = Boolean(inc.closedAt);
  const set = (patch: Partial<ActionItem>) =>
    incidents.update(inc.id, (i) => updateAction(i, a.id, patch));
  const [text, setText] = useState(a.text);
  const [owner, setOwner] = useState(a.owner);
  const [wi, setWi] = useState(a.workItemId ? `#${a.workItemId}` : '');
  useEffect(() => setText(a.text), [a.text]);
  useEffect(() => setOwner(a.owner), [a.owner]);
  useEffect(() => setWi(a.workItemId ? `#${a.workItemId}` : ''), [a.workItemId]);
  return (
    <tr>
      <td>
        <input
          type="checkbox"
          checked={a.done}
          disabled={closed}
          aria-label={`Done: ${a.text}`}
          onChange={(e) => set({ done: e.target.checked })}
        />
      </td>
      <td>
        <input
          className={styles.input}
          value={text}
          disabled={closed}
          aria-label="Action"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text.trim() && text !== a.text && set({ text: text.trim() })}
        />
      </td>
      <td>
        <input
          className={styles.input}
          value={owner}
          disabled={closed}
          placeholder="Owner"
          aria-label="Owner"
          aria-invalid={!a.owner.trim() || undefined}
          onChange={(e) => setOwner(e.target.value)}
          onBlur={() => owner !== a.owner && set({ owner: owner.trim() })}
        />
      </td>
      <td>
        <input
          type="date"
          className={styles.input}
          value={a.due ?? ''}
          disabled={closed}
          aria-label="Due date"
          aria-invalid={!a.due || undefined}
          onChange={(e) => set({ due: e.target.value || undefined })}
        />
      </td>
      <td>
        <select
          className={styles.input}
          value={a.priority}
          disabled={closed}
          aria-label="Priority"
          onChange={(e) => set({ priority: e.target.value as Priority })}
        >
          {PRIORITIES.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </td>
      <td>
        <input
          className={styles.input}
          value={wi}
          disabled={closed}
          placeholder="#12345"
          aria-label="Work item"
          onChange={(e) => setWi(e.target.value)}
          onBlur={() => set({ workItemId: parseWorkItemId(wi) })}
        />
      </td>
      <td>
        {!closed && (
          <Button
            variant="ghost"
            aria-label={`Remove action: ${a.text}`}
            onClick={() =>
              incidents.update(inc.id, (i) => removeAction(i, a.id, incidents.actor()))
            }
          >
            Remove
          </Button>
        )}
      </td>
    </tr>
  );
}

function Actions({ inc }: { inc: Incident }) {
  const [text, setText] = useState('');
  const closed = Boolean(inc.closedAt);
  const [reason, setReason] = useState(inc.review.noActionsReason ?? '');
  useEffect(() => setReason(inc.review.noActionsReason ?? ''), [inc.review.noActionsReason]);
  return (
    <section className={styles.section} aria-labelledby="aar-actions">
      <h2 id="aar-actions" className={styles.h2}>
        Follow-up actions
      </h2>
      <p className={styles.muted}>
        Each needs an owner and a due date. Think about runbook fixes, alert thresholds, monitoring
        gaps and tooling, so the next responder has it easier. Add the ADO work item that tracks it.
      </p>
      {liveActions(inc).length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.actions}>
            <thead>
              <tr>
                <th>Done</th>
                <th>Action</th>
                <th>Owner</th>
                <th>Due</th>
                <th>Priority</th>
                <th>Work item</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {liveActions(inc).map((a) => (
                <ActionRow key={a.id} inc={inc} a={a} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!closed && (
        <form
          className={styles.composerRow}
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            incidents.update(inc.id, (i) => addAction(i, { text }));
            setText('');
          }}
        >
          <input
            className={styles.input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add an action, e.g. Add vpxd memory alert at 85%"
            aria-label="New follow-up action"
          />
          <Button type="submit" disabled={!text.trim()}>
            Add action
          </Button>
        </form>
      )}
      {!liveActions(inc).length && (
        <label className={styles.field}>
          Or, why no follow-up is needed
          <input
            className={styles.input}
            value={reason}
            disabled={closed}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() =>
              reason !== (inc.review.noActionsReason ?? '') &&
              incidents.update(inc.id, (i) => setReview(i, { noActionsReason: reason }))
            }
            placeholder="e.g. Upstream provider outage, nothing for us to change"
          />
        </label>
      )}
    </section>
  );
}

export default function IncidentReport({
  inc,
  actor,
  all,
  closeKind,
  onCloseKind,
  onGoTo,
}: {
  inc: Incident;
  actor: string;
  all: Incident[];
  closeKind: ClosureKind;
  onCloseKind: (k: ClosureKind) => void;
  onGoTo: (where: CheckWhere) => void;
}) {
  const siteUrl = useBaseUrl('/', { absolute: true });
  const { environment } = useAiConfig();
  const [copied, setCopied] = useState(false);
  const md = () => reportMarkdown(inc, Date.now(), all);

  return (
    <div className={styles.report}>
      <div className={styles.toolbar}>
        <Button
          variant="primary"
          onClick={() => window.print()}
          title="Print, or choose “Save as PDF”"
        >
          Print / save as PDF
        </Button>
        <Button
          variant="ghost"
          icon={<DownloadIcon />}
          onClick={() => download(reportFileName(inc, 'md'), md(), 'text/markdown')}
        >
          Download markdown
        </Button>
        <Button
          variant="ghost"
          icon={<CopyIcon />}
          onClick={() => {
            void copyText(md()).then((ok) => {
              if (!ok) return;
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy markdown'}
        </Button>
        <Button
          variant="ghost"
          icon={<DownloadIcon />}
          title="The whole record, for archiving or importing elsewhere"
          onClick={() => {
            downloadJson(
              reportFileName(inc, 'json'),
              incidentExport(
                inc,
                new URL(siteUrl, window.location.origin).href,
                Date.now(),
                environment?.label,
              ),
            );
            markIncidentExported(inc.id);
          }}
        >
          Download JSON
        </Button>
      </div>

      <section className={styles.section} aria-labelledby="aar-metrics">
        <h2 id="aar-metrics" className={styles.h2}>
          Key metrics
        </h2>
        <MetricsTable inc={inc} />
        <p className={styles.muted}>
          From the key times on the timeline tab. Correct them there if the impact started earlier
          than the declaration.
        </p>
      </section>

      <Draft inc={inc} actor={actor} />
      <Actions inc={inc} />
      <Procedures inc={inc} actor={actor} />

      <section className={styles.section} aria-labelledby="aar-close">
        <h2 id="aar-close" className={styles.h2}>
          Close the incident
        </h2>
        <CloseOut inc={inc} actor={actor} kind={closeKind} onKind={onCloseKind} onGoTo={onGoTo} />
      </section>
    </div>
  );
}
