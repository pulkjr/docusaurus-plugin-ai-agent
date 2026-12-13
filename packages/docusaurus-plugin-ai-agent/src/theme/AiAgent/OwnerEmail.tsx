import React, { useEffect, useRef, useState } from 'react';
import { useAgent } from '../../client/agentStore.js';
import { copyText } from '../../client/outbound.js';
import { useAiConfig } from '../../client/config.js';
import { streamChat } from '../../client/llm/chatClient.js';
import { toApiError, type ApiError } from '../../client/llm/errors.js';
import { incidents } from '../../client/useIncidents.js';
import { useWorklog } from '../../client/useWorklog.js';
import type { PageNote } from '../../client/annotations.js';
import {
  MAILTO_MAX,
  absoluteUrl,
  emailsOf,
  improvementEmailMessages,
  improvementEmailTemplate,
  mailtoHref,
  parseEmailDraft,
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
export default function OwnerEmail({
  procedureTitle,
  procedureUrl,
  owners,
  revision,
  notes,
  context,
  onClose,
}: {
  procedureTitle: string;
  procedureUrl: string;
  owners?: string[];
  revision?: DocRevision;
  notes: PageNote[];
  context: string;
  onClose: () => void;
}) {
  const config = useAiConfig();
  const { apiKey, model, openKeyModal } = useAgent();
  const log = useWorklog();
  const sender = incidents.actor();
  const input = {
    procedureTitle,
    // Rendered in the browser only; during SSR the site-relative URL is fine.
    procedureUrl:
      typeof window === 'undefined'
        ? procedureUrl
        : absoluteUrl(procedureUrl, window.location.origin),
    revision,
    notes,
    context,
    sender,
  };
  const initial = improvementEmailTemplate(input);
  const [to, setTo] = useState(emailsOf(owners).join(', '));
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [status, setStatus] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const canAi = config.aiEnabled && Boolean(config.endpoint);
  const named = (owners ?? []).filter((o) => !emailsOf([o]).length);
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
  const tooLong = mailtoHref(recipients, draft).length > MAILTO_MAX;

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
      {!to.trim() && (
        <p className={styles.muted}>
          {named.length
            ? `Owner: ${named.join(', ')}. Add their email address.`
            : 'No owner is set on this procedure (front matter “owner”). Add who should get it.'}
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
          href={mailtoHref(recipients, draft, !tooLong)}
          onClick={() => {
            if (tooLong) void copy(body, 'Too long for a mail link: the message is');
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
      {tooLong && (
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
