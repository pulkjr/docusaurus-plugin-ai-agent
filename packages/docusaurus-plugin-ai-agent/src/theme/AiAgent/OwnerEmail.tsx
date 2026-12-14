import React, { useEffect, useRef, useState } from 'react';
import { useAgent } from '../../client/agentStore.js';
import { copyText } from '../../client/outbound.js';
import { useAiConfig } from '../../client/config.js';
import { streamChat } from '../../client/llm/chatClient.js';
import { toApiError, type ApiError } from '../../client/llm/errors.js';
import { incidents } from '../../client/useIncidents.js';
import { useDocsData } from '../../client/hooks.js';
import type { DocsData } from '../../client/data.js';
import { findPage } from '../../client/data.js';
import { useWorklog } from '../../client/useWorklog.js';
import type { PageNote } from '../../client/annotations.js';
import {
  EXCERPT_SHORT,
  absoluteUrl,
  improvementEmailMessages,
  improvementEmailTemplate,
  mailtoPlan,
  ownerRecipients,
  parseEmailDraft,
  resolveStepTarget,
  type StepTarget,
} from '../../client/ownerEmail.js';
import type { DocRevision } from '../../shared/types.js';
import Button, { buttonClass } from './Button.js';
import styles from './annotator.module.css';

/** Record that these notes went to the owner (shown on the note, the AAR and the work log). */
function markSent(notes: PageNote[], log: ReturnType<typeof useWorklog>, at = Date.now()) {
  const byInc = new Map<string, Set<string>>();
  for (const n of notes) {
    if ('incidentId' in n.from) {
      const set = byInc.get(n.from.incidentId) ?? new Set();
      set.add(n.from.entryId);
      byInc.set(n.from.incidentId, set);
    } else {
      log.updateNote(n.from.runId, n.from.noteId, { sentAt: at });
    }
  }
  for (const [id, ids] of byInc) {
    incidents.update(id, (i) => ({
      ...i,
      updatedAt: at,
      entries: i.entries.map((e) =>
        ids.has(e.id) && e.annotation ? { ...e, annotation: { ...e.annotation, sentAt: at } } : e,
      ),
    }));
  }
}

/**
 * "Email the process owner": a draft of the improvement notes for one
 * procedure, to send from the user's own mail app (the site never sends mail).
 */
export default function OwnerEmail(props: OwnerEmailProps) {
  // The draft is built from the index (source files, step links), so wait for it, but not
  // forever: a stalled fetch must not leave "Preparing the email…" on screen.
  const { data, error } = useDocsData();
  const [gaveUp, setGaveUp] = useState(false);
  const waiting = !data && !error && !gaveUp;
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setGaveUp(true), INDEX_WAIT_MS);
    return () => clearTimeout(t);
  }, [waiting]);
  if (waiting) return <p role="status">Preparing the email…</p>;
  return <OwnerEmailForm {...props} data={data} />;
}

/** How long to wait for the docs index before drafting without it. */
export const INDEX_WAIT_MS = 5000;
export const INDEX_UNAVAILABLE = 'Docs index unavailable; source file and step link omitted.';

interface OwnerEmailProps {
  procedureTitle: string;
  procedureUrl: string;
  owners?: string[];
  revision?: DocRevision;
  notes: PageNote[];
  /** Recorded outputs to quote (the latest per step the notes are about). */
  evidence?: PageNote[];
  context: string;
  onClose: () => void;
}

function OwnerEmailForm({
  procedureTitle,
  procedureUrl,
  owners,
  revision,
  notes,
  evidence,
  context,
  onClose,
  data,
}: OwnerEmailProps & { data?: DocsData }) {
  const config = useAiConfig();
  const { apiKey, model, openKeyModal } = useAgent();
  const log = useWorklog();
  const sender = incidents.actor();
  // Rendered in the browser only; during SSR the site-relative URL is fine.
  const origin = typeof window === 'undefined' ? undefined : window.location.origin;
  // Each step's own doc: its source file, owner and revision (plan E3).
  const steps: Record<string, StepTarget> = {};
  const quoted = new Map<string, PageNote>();
  for (const n of evidence ?? []) {
    if (n.kind === 'output' && notes.some((x) => x.pageUrl === n.pageUrl)) {
      const prev = quoted.get(n.pageUrl);
      if (!prev || prev.at <= n.at) quoted.set(n.pageUrl, n);
    }
  }
  const emailNotes = [...notes, ...Array.from(quoted.values())].sort((a, b) => a.at - b.at);
  if (data) {
    for (const n of emailNotes) {
      const t = steps[n.pageUrl] ?? resolveStepTarget(n, (u) => findPage(data, u), origin);
      if (t) steps[n.pageUrl] = t;
    }
  }
  const input = {
    procedureTitle,
    procedureUrl: origin ? absoluteUrl(procedureUrl, origin) : procedureUrl,
    revision,
    notes: emailNotes,
    context,
    sender,
    steps,
  };
  const initial = improvementEmailTemplate(input);
  const compact = improvementEmailTemplate({
    ...input,
    excerpt: EXCERPT_SHORT,
    fullOutputNote: 'Full output: copied to your clipboard when you opened this email.',
  });
  const who = ownerRecipients(Object.values(steps), owners, procedureTitle);
  const [to, setTo] = useState(who.emails.join(', '));
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  // The index can arrive after the 5s fallback: re-draft if the text is still the generated one,
  // else offer a button so the user's edits are never overwritten.
  const startedWithData = useRef(Boolean(data));
  const generated = useRef({
    to: who.emails.join(', '),
    subject: initial.subject,
    body: initial.body,
  });
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [status, setStatus] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const refreshDraft = () => {
    setTo(who.emails.join(', '));
    setSubject(initial.subject);
    setBody(initial.body);
    generated.current = { to: who.emails.join(', '), subject: initial.subject, body: initial.body };
    setStale(false);
  };
  useEffect(() => {
    if (!data || startedWithData.current) return;
    startedWithData.current = true;
    if (body === generated.current.body) {
      if (to === generated.current.to) setTo(who.emails.join(', ')); // else keep the address as typed
      setSubject(initial.subject);
      setBody(initial.body);
      generated.current = {
        to: who.emails.join(', '),
        subject: initial.subject,
        body: initial.body,
      };
    } else setStale(true);
    // Runs once, when the index first arrives.
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const canAi = config.aiEnabled && Boolean(config.endpoint);
  const recipients = to
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const draftAi = async () => {
    if (!apiKey || !config.endpoint) {
      openKeyModal();
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    let out = '';
    try {
      await streamChat({
        conn: { endpoint: config.endpoint, apiKey, keyLockedMatcher: config.keyLockedMatcher },
        model,
        messages: improvementEmailMessages(input, config.systemPromptExtra),
        signal: controller.signal,
        onText: (d) => {
          out += d;
          const p = parseEmailDraft(out, initial.subject);
          setSubject(p.subject);
          setBody(p.body);
        },
      });
    } catch (err) {
      const e = toApiError(err);
      if (e.kind !== 'aborted') setError(e);
    } finally {
      setBusy(false);
      abort.current = null;
    }
  };

  const copy = async (text: string, what: string) => {
    try {
      if (!(await copyText(text))) throw new Error('no clipboard');
      setStatus(`${what} copied.`);
    } catch {
      setStatus('Could not copy; select the text and copy it yourself.');
    }
  };

  const draft = { subject, body };
  // Compact only stands in for the generated text, never for the user's edits.
  const plan = mailtoPlan(recipients, draft, body === initial.body ? compact : undefined);

  return (
    <div className={styles.editor} role="group" aria-label={`Email the owner of ${procedureTitle}`}>
      <label className={styles.field}>
        To
        <input
          className={styles.text}
          value={to}
          placeholder="owner@example.com"
          onChange={(e) => setTo(e.target.value)}
        />
      </label>
      {!data && (
        <p className={styles.warn} role="status">
          {INDEX_UNAVAILABLE}
        </p>
      )}
      {data && stale && (
        <p className={styles.warn} role="status">
          Docs index loaded.{' '}
          <Button variant="ghost" onClick={refreshDraft}>
            Refresh draft
          </Button>
        </p>
      )}
      {!to.trim() && (
        <p className={styles.warn} role="status">
          {who.notice ||
            `No owner address found for “${procedureTitle}”. The message is kept: add an address, or copy it instead.`}
        </p>
      )}
      <label className={styles.field}>
        Subject
        <input
          className={styles.text}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        />
      </label>
      <label className={styles.field}>
        Message
        <textarea
          className={styles.text}
          rows={10}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      {error && (
        <p className={styles.warn} role="alert">
          {error.kind === 'keyLocked'
            ? 'Your API key is locked. Unlock it on the proxy, then try again: the same key keeps working.'
            : error.message}
        </p>
      )}
      <div className={styles.actions}>
        {canAi &&
          (busy ? (
            <Button onClick={() => abort.current?.abort()}>Stop</Button>
          ) : (
            <Button onClick={() => void draftAi()} title="Rewrite the email from the notes with AI">
              Draft with AI
            </Button>
          ))}
        <a
          className={buttonClass('primary')}
          href={plan.href}
          onClick={() => {
            if (plan.copy) void copy(plan.copy, 'The full message is');
          }}
        >
          Open in mail app
        </a>
        <Button
          variant="ghost"
          onClick={() => void copy(`Subject: ${subject}\n\n${body}`, 'Email')}
        >
          Copy
        </Button>
        <Button
          variant="ghost"
          title="Mark these notes as sent to the owner"
          onClick={() => {
            markSent(notes, log);
            setStatus('Marked as sent.');
            onClose();
          }}
        >
          Mark as sent
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {plan.mode === 'short' && (
        <p className={styles.muted}>
          The message is long for a mail link, so the mail app gets shorter output excerpts and the
          full message is copied: paste it in if you need all of it.
        </p>
      )}
      {plan.mode === 'copy' && (
        <p className={styles.muted}>
          The message is too long for a mail link: “Open in mail app” fills in the subject and
          copies the message, paste it in.
        </p>
      )}
      <p className={styles.muted} aria-live="polite">
        {status}
      </p>
    </div>
  );
}
