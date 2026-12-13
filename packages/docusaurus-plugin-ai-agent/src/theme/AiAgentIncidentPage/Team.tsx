import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useAiConfig } from '../../client/config.js';
import { useAgent, type ToolActivity as Tool } from '../../client/agentStore.js';
import { keyStore } from '../../client/keyStore.js';
import { copyText } from '../../client/outbound.js';
import { milestoneCommand } from '../../client/milestoneCommand.js';
import { incidents, useIncidents } from '../../client/useIncidents.js';
import {
  addEntry,
  addEscalation,
  CATEGORY_LABEL,
  ESCALATION_KIND_LABEL,
  escalationsOf,
  formatDuration,
  MAX_AGENT_ANSWER,
  parseEscalate,
  parseNote,
  setSpecialist,
  utcTime,
  type Incident,
} from '../../client/incident.js';
import {
  buildPersonaPrompt,
  initials,
  parseSpecialist,
  personaThread,
  resolvePersonas,
  specialistMessages,
  threadMessages,
  withSpecialist,
  type Persona,
} from '../../client/personas.js';
import { loadDocsData } from '../../client/data.js';
import { getSearchClient } from '../../client/search/searchClient.js';
import { runAgent } from '../../client/llm/agentLoop.js';
import { streamChat } from '../../client/llm/chatClient.js';
import { toApiError, type ApiError } from '../../client/llm/errors.js';
import { createToolImpls, TOOL_DEFINITIONS } from '../../client/llm/tools.js';
import type { ChatMessage, ConnectionConfig } from '../../client/llm/types.js';
import Button from '../AiAgent/Button.js';
import Markdown from '../AiAgent/Markdown.js';
import ToolActivity from '../AiAgent/ToolActivity.js';
import { useNow } from './util.js';
import styles from './team.module.css';

interface Run {
  question: string;
  answer: string;
  tools: Tool[];
  error?: ApiError;
}

function ErrorText({ error }: { error: ApiError }) {
  if (error.kind === 'keyLocked') {
    return (
      <>Your API key is locked. Unlock it on the proxy, then retry: the same key keeps working.</>
    );
  }
  return <>{error.message}</>;
}

function useConn(): () => ConnectionConfig | null {
  const config = useAiConfig();
  return useCallback(() => {
    const key = keyStore.getKey();
    if (!key || !config.endpoint) return null;
    return { endpoint: config.endpoint, apiKey: key, keyLockedMatcher: config.keyLockedMatcher };
  }, [config.endpoint, config.keyLockedMatcher]);
}

/** Name, focus and brief of the subject-matter expert: drafted by the model, editable. */
function SpecialistBrief({
  inc,
  busy,
  error,
  onBrief,
}: {
  inc: Incident;
  busy: boolean;
  error: string | null;
  onBrief: () => void;
}) {
  const { actor } = useIncidents();
  const s = inc.specialist;
  const [name, setName] = useState(s?.name ?? '');
  const [focus, setFocus] = useState(s?.focus ?? '');
  const [brief, setBrief] = useState(s?.brief ?? '');
  useEffect(() => {
    setName(s?.name ?? '');
    setFocus(s?.focus ?? '');
    setBrief(s?.brief ?? '');
  }, [s?.name, s?.focus, s?.brief]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (error) setOpen(true);
  }, [error]);
  const dirty =
    name !== (s?.name ?? '') || focus !== (s?.focus ?? '') || brief !== (s?.brief ?? '');
  return (
    <details
      className={styles.brief}
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        {busy
          ? 'Briefing the specialist from the incident…'
          : s
            ? `Specialist brief (${s.source === 'model' ? 'drafted by the model' : `edited by ${s.by}`})`
            : 'Specialist brief'}
      </summary>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <p className={styles.muted}>
        The brief tells the expert which technology to specialise in. It is drafted from the title,
        affected services and timeline; correct it if it picked the wrong specialty.
      </p>
      <label className={styles.field}>
        <span>Specialist</span>
        <input
          className={styles.input}
          value={name}
          maxLength={60}
          placeholder="e.g. vSphere storage SME"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className={styles.field}>
        <span>Focus on this incident</span>
        <input
          className={styles.input}
          value={focus}
          maxLength={300}
          onChange={(e) => setFocus(e.target.value)}
        />
      </label>
      <label className={styles.field}>
        <span>Brief</span>
        <textarea
          className={styles.input}
          rows={5}
          value={brief}
          maxLength={2000}
          placeholder="You are an expert in…"
          onChange={(e) => setBrief(e.target.value)}
        />
      </label>
      <div className={styles.row}>
        <Button
          variant="primary"
          disabled={!dirty || !name.trim() || !brief.trim() || Boolean(inc.closedAt)}
          onClick={() =>
            incidents.update(inc.id, (i) =>
              setSpecialist(i, { name, focus, brief, by: actor || 'Unknown', source: 'human' }),
            )
          }
        >
          Save brief
        </Button>
        <Button disabled={busy || Boolean(inc.closedAt)} onClick={onBrief}>
          {s ? 'Re-brief from the incident' : 'Brief from the incident'}
        </Button>
      </div>
    </details>
  );
}

function Conversation({
  inc,
  persona,
  run,
  onAsk,
  onStop,
  onDismiss,
}: {
  inc: Incident;
  persona: Persona;
  run?: Run;
  onAsk: (q: string) => void;
  onStop: () => void;
  onDismiss: () => void;
}) {
  const { apiKey, openKeyModal } = useAgent();
  const { actor } = useIncidents();
  const [text, setText] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const thread = personaThread(inc, persona.id);
  const busy = Boolean(run && !run.error);
  const closed = Boolean(inc.closedAt);

  useEffect(() => {
    setHint(null);
    setText('');
  }, [persona.id]);
  useEffect(() => {
    if (run && !run.answer) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [run]);

  const submit = () => {
    const value = text.trim();
    if (!value) return;
    const m = /^\/(note|escalate|done|skip)(?:\s+([\s\S]*))?$/.exec(value);
    if (m) {
      const arg = (m[2] ?? '').trim();
      if (m[1] === 'done' || m[1] === 'skip') {
        const r = milestoneCommand(inc, m[1], arg);
        setHint(r.hint);
        if (!r.ok) return;
      } else if (m[1] === 'note') {
        const parsed = parseNote(arg);
        if (!parsed.text) {
          setHint('Usage: /note <text>. Start with m:, c:, e:… to set the category.');
          return;
        }
        incidents.update(inc.id, (i) => addEntry(i, { ...parsed, source: 'human' }, actor));
        setHint(`Logged to the timeline as ${CATEGORY_LABEL[parsed.category]}.`);
      } else {
        const { kind, to } = parseEscalate(arg);
        if (!to) {
          setHint('Usage: /escalate [vendor|tier|team|mgmt] <who, case number…>');
          return;
        }
        incidents.update(inc.id, (i) => addEscalation(i, { kind, to }, actor));
        setHint(
          `Escalation to ${to} (${ESCALATION_KIND_LABEL[kind].toLowerCase()}) logged. Add the case number on the incident page.`,
        );
      }
      setText('');
      return;
    }
    if (!apiKey) {
      openKeyModal();
      return;
    }
    setHint(null);
    setText('');
    onAsk(value);
  };

  const copy = (id: string, s: string) => {
    void copyText(s).then((ok) => {
      if (!ok) return;
      setCopied(id);
      setTimeout(() => setCopied(null), 1500);
    });
  };

  return (
    <section className={styles.convo} aria-labelledby="persona-name">
      <header className={styles.convoHead}>
        <span className={styles.avatar} aria-hidden data-persona={persona.id}>
          {initials(persona.name)}
        </span>
        <div>
          <h2 id="persona-name" className={styles.h2}>
            {persona.name}
          </h2>
          <p className={styles.muted}>{persona.intro || persona.role}</p>
        </div>
      </header>

      <ol className={styles.thread} aria-label={`Conversation with ${persona.name}`}>
        {thread.map((e) => (
          <li key={e.id} className={styles.turn}>
            <div className={styles.question}>
              <span className={styles.who}>
                {e.actor} <time dateTime={new Date(e.at).toISOString()}>{utcTime(e.at)}</time>
              </span>
              <p>{e.text}</p>
            </div>
            <div className={styles.answer}>
              <Markdown>{e.detail ?? '_No answer was recorded._'}</Markdown>
              {e.detail && (
                <Button variant="ghost" onClick={() => copy(e.id, e.detail!)}>
                  {copied === e.id ? 'Copied' : 'Copy answer'}
                </Button>
              )}
            </div>
          </li>
        ))}
        {run && (
          <li className={styles.turn} aria-live="polite" aria-busy={busy}>
            <div className={styles.question}>
              <span className={styles.who}>{actor || 'You'}</span>
              <p>{run.question}</p>
            </div>
            <div className={styles.answer}>
              <ToolActivity tools={run.tools} />
              {run.answer ? (
                <Markdown>{run.answer}</Markdown>
              ) : (
                !run.error && <p className={styles.muted}>{persona.name} is thinking…</p>
              )}
              {run.error && (
                <div className={styles.error} role="alert">
                  <ErrorText error={run.error} />{' '}
                  <Button onClick={() => onAsk(run.question)}>Retry</Button>{' '}
                  <Button variant="ghost" onClick={onDismiss}>
                    Dismiss
                  </Button>
                </div>
              )}
              {busy && <Button onClick={onStop}>Stop</Button>}
            </div>
          </li>
        )}
      </ol>
      <div ref={endRef} />

      {closed ? (
        <p className={styles.muted}>This incident is closed. Reopen it to ask more questions.</p>
      ) : (
        <>
          {persona.starters.length > 0 && (
            <div className={styles.starters} aria-label="Suggested questions" role="group">
              {persona.starters.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={styles.starter}
                  disabled={busy}
                  onClick={() => (apiKey ? onAsk(s) : openKeyModal())}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          <form
            className={styles.composer}
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              className={styles.input}
              rows={2}
              value={text}
              aria-label={`Ask the ${persona.name}`}
              placeholder={`Ask the ${persona.name}…  (/note and /escalate log to the timeline)`}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
              Ask
            </Button>
          </form>
          {hint && (
            <p className={styles.muted} role="status">
              {hint}
            </p>
          )}
          <p className={styles.muted}>
            Questions and answers are saved to the incident timeline under{' '}
            {CATEGORY_LABEL[persona.category]}. Answers can be wrong: check them against the
            runbooks.
          </p>
        </>
      )}
    </section>
  );
}

export interface TeamRequest {
  persona: string;
  text: string;
  /** Distinguishes two identical requests. */
  nonce: number;
}

/**
 * The incident team, as a tab of the incident page: members on the left, the
 * selected member's conversation on the right.
 */
export default function IncidentTeam({
  inc,
  personaId,
  onSelect,
  request,
  onBusyChange,
}: {
  inc: Incident;
  personaId: string | null;
  onSelect: (personaId: string) => void;
  /** A question to ask as soon as the team is shown (header shortcuts). */
  request?: TeamRequest;
  onBusyChange?: (busy: boolean) => void;
}) {
  const config = useAiConfig();
  const { siteConfig } = useDocusaurusContext();
  const { apiKey, model, openKeyModal } = useAgent();
  const now = useNow();
  const conn = useConn();

  const team = useMemo(
    () => resolvePersonas(config.incident.personas).map((p) => withSpecialist(p, inc)),
    [config.incident.personas, inc],
  );
  const persona = team.find((p) => p.id === personaId) ?? team[0];

  const [runs, setRuns] = useState<Record<string, Run>>({});
  const aborts = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const map = aborts.current;
    return () => map.forEach((c) => c.abort());
  }, []);
  const setRun = useCallback(
    (id: string, fn: (r: Run | undefined) => Run | undefined) =>
      setRuns((all) => {
        const next = fn(all[id]);
        const { [id]: _, ...rest } = all;
        return next ? { ...rest, [id]: next } : rest;
      }),
    [],
  );

  const ask = useCallback(
    async (p: Persona, question: string) => {
      const c = conn();
      if (!c) {
        openKeyModal();
        return;
      }
      const cur = incidents.get(inc.id);
      if (!cur || cur.closedAt || aborts.current.has(p.id)) return;
      const controller = new AbortController();
      aborts.current.set(p.id, controller);
      setRun(p.id, () => ({ question, answer: '', tools: [] }));
      const sentAt = Date.now();
      let answer = '';
      try {
        const messages: ChatMessage[] = [
          {
            role: 'system',
            content: buildPersonaPrompt({
              siteTitle: siteConfig.title,
              extra: config.systemPromptExtra,
              persona: p,
              team,
              incident: cur,
            }),
          },
          ...threadMessages(personaThread(cur, p.id)),
          { role: 'user', content: question },
        ];
        let impls = {};
        if (p.tools.length) {
          const data = await loadDocsData(config.dataPath);
          impls = createToolImpls({
            search: getSearchClient(config.dataPath),
            data,
            maxChars: config.toolResultChars,
            // Runbooks the team already opened on this incident rank first.
            contextUrls: cur.entries.flatMap((e) => (e.link ? [e.link.url] : [])),
          });
        }
        await runAgent({
          conn: c,
          model,
          messages,
          tools: p.tools.map((n) => TOOL_DEFINITIONS[n]),
          impls,
          maxToolRounds: config.maxToolRounds,
          signal: controller.signal,
          onEvent: (e) => {
            if (e.type === 'text') {
              answer += e.delta;
              setRun(p.id, (r) => r && { ...r, answer });
            } else if (e.type === 'tool_start') {
              setRun(
                p.id,
                (r) =>
                  r && {
                    ...r,
                    tools: [
                      ...r.tools,
                      { id: e.id, name: e.name, args: e.args, status: 'running' },
                    ],
                  },
              );
            } else if (e.type === 'tool_end') {
              setRun(
                p.id,
                (r) =>
                  r && {
                    ...r,
                    tools: r.tools.map((t) =>
                      t.id === e.id ? { ...t, status: e.ok ? 'ok' : 'error' } : t,
                    ),
                  },
              );
            }
          },
        });
        incidents.update(inc.id, (i) =>
          i.closedAt
            ? i
            : addEntry(
                i,
                {
                  category: p.category,
                  source: 'agent',
                  text: question,
                  detail:
                    answer.length > MAX_AGENT_ANSWER
                      ? answer.slice(0, MAX_AGENT_ANSWER - 1) + '…'
                      : answer,
                  at: sentAt,
                  persona: { id: p.id, name: p.name },
                },
                incidents.actor() || 'Unknown',
              ),
        );
        setRun(p.id, () => undefined);
      } catch (err) {
        const e = toApiError(err);
        setRun(p.id, (r) =>
          e.kind === 'aborted' && !answer
            ? undefined
            : r && { ...r, error: e.kind === 'aborted' ? undefined : e },
        );
        if (e.kind === 'aborted' && answer) {
          // Keep what was said before Stop, marked as cut short.
          incidents.update(inc.id, (i) =>
            i.closedAt
              ? i
              : addEntry(
                  i,
                  {
                    category: p.category,
                    source: 'agent',
                    text: question,
                    detail: `${answer.slice(0, MAX_AGENT_ANSWER - 40)}\n\n_(stopped)_`,
                    at: sentAt,
                    persona: { id: p.id, name: p.name },
                  },
                  incidents.actor() || 'Unknown',
                ),
          );
          setRun(p.id, () => undefined);
        }
      } finally {
        aborts.current.delete(p.id);
      }
    },
    [conn, openKeyModal, inc.id, siteConfig.title, config, model, team, setRun],
  );

  // Brief the subject-matter expert from the incident (a small, tool-less call).
  const [briefing, setBriefing] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const brief = useCallback(async () => {
    const c = conn();
    const cur = incidents.get(inc.id);
    if (!c || !cur || cur.closedAt) return;
    setBriefing(true);
    setBriefError(null);
    try {
      const turn = await streamChat({ conn: c, model, messages: specialistMessages(cur) });
      const parsed = parseSpecialist(turn.content);
      if (!parsed) {
        setBriefError(
          'The model did not reply in the expected shape. Write the brief yourself, or try again.',
        );
        return;
      }
      incidents.update(inc.id, (i) =>
        setSpecialist(i, { ...parsed, by: incidents.actor() || 'Unknown', source: 'model' }),
      );
    } catch (err) {
      const e = toApiError(err);
      setBriefError(
        e.kind === 'keyLocked'
          ? 'Your API key is locked. Unlock it on the proxy, then brief again.'
          : `Could not brief the specialist: ${e.message}`,
      );
    } finally {
      setBriefing(false);
    }
  }, [conn, inc.id, model]);

  const hasSme = team.some((p) => p.id === 'sme');
  const tried = useRef(false);
  useEffect(() => {
    if (!hasSme || tried.current || inc.specialist || inc.closedAt || !apiKey) return;
    if (!config.aiEnabled) return;
    tried.current = true;
    void brief();
  }, [hasSme, inc.specialist, inc.closedAt, apiKey, config.aiEnabled, brief]);

  // "Suggest next checks" / "Draft status update" in the header land here with a question.
  const handled = useRef<number | null>(null);
  useEffect(() => {
    if (!request || handled.current === request.nonce) return;
    handled.current = request.nonce;
    const p = team.find((t) => t.id === request.persona) ?? persona;
    if (!p) return;
    if (apiKey) void ask(p, request.text);
    else openKeyModal();
  }, [request, team, persona, apiKey, ask, openKeyModal]);

  const busy = Object.values(runs).some((r) => !r.error);
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);

  if (!persona) return <p>No team members are configured for incidents on this site.</p>;

  const waiting = escalationsOf(inc).filter((e) => !e.engagedAt && !e.releasedAt);

  return (
    <div className={styles.team}>
      {waiting.length > 0 && (
        <p className={styles.callout}>
          Waiting on {waiting.map((e) => e.to).join(', ')} for{' '}
          {formatDuration(Math.max(0, now - Math.min(...waiting.map((e) => e.escalatedAt))))}. Ask
          the coach whether to chase or escalate further.
        </p>
      )}
      {!config.aiEnabled ? (
        <p className={styles.callout}>The agent is not set up on this site.</p>
      ) : !apiKey ? (
        <p className={styles.callout}>
          The team answers with your API key.{' '}
          <Button variant="primary" onClick={openKeyModal}>
            Add an API key
          </Button>
        </p>
      ) : null}

      <div className={styles.room}>
        <nav className={styles.rail} aria-label="Incident team">
          <h2 className={styles.railHead}>Team</h2>
          <ul>
            {team.map((p) => {
              const r = runs[p.id];
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className={styles.member}
                    aria-pressed={p.id === persona.id}
                    onClick={() => onSelect(p.id)}
                  >
                    <span className={styles.avatar} aria-hidden data-persona={p.id}>
                      {initials(p.name)}
                    </span>
                    <span className={styles.memberText}>
                      <span className={styles.memberName}>{p.name}</span>
                      <span className={styles.memberRole}>
                        {r && !r.error
                          ? 'Answering…'
                          : r?.error
                            ? 'Could not answer'
                            : p.id === 'sme' && briefing
                              ? 'Getting briefed…'
                              : p.role}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className={styles.muted}>
            Each one sees this incident&apos;s timeline, escalations and impact.
          </p>
        </nav>
        <div className={styles.main}>
          {persona.id === 'sme' && (
            <SpecialistBrief inc={inc} busy={briefing} error={briefError} onBrief={brief} />
          )}
          <Conversation
            inc={inc}
            persona={persona}
            run={runs[persona.id]}
            onAsk={(q) => void ask(persona, q)}
            onStop={() => aborts.current.get(persona.id)?.abort()}
            onDismiss={() => setRun(persona.id, () => undefined)}
          />
        </div>
      </div>
    </div>
  );
}
