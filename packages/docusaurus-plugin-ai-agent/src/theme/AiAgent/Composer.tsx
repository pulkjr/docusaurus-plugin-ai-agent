import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useHistory } from '@docusaurus/router';
import { useAgent, type SendResult } from '../../client/agentStore.js';
import { milestoneCommand } from '../../client/milestoneCommand.js';
import { incidents } from '../../client/useIncidents.js';
import {
  addEscalation,
  CATEGORY_LABEL,
  ESCALATION_KIND_LABEL,
  parseEscalate,
  parseNote,
} from '../../client/incident.js';
import { DEFAULT_TITLE } from '../../client/chats.js';
import { useAiConfig } from '../../client/config.js';
import { useWorklog } from '../../client/useWorklog.js';
import { saveProcessNote } from '../../client/saveNote.js';
import { pageKind } from './PinPage.js';
import { useCurrentPage } from '../../client/hooks.js';
import { parseSlashCommand } from '../../client/skills/render.js';
import { useSkillsForContext } from './useSkillsForContext.js';
import { clientCommandAvailable, usageOf } from '../../client/helpCatalog.js';
import HelpList from './HelpList.js';
import Button from './Button.js';
import { CLIENT_COMMANDS, type ClientCommand, type Skill } from '../../shared/types.js';
import { SendIcon, StopIcon } from './icons.js';
import SecretWarning from './SecretWarning.js';
import { maskSecrets } from '../../client/redact.js';
import styles from './styles.module.css';

/** Slash-menu entries for browser-only commands; shaped like skills so the menu treats them alike. */
const CLIENT_COMMAND_ITEMS: Skill[] = Object.entries(CLIENT_COMMANDS).map(
  ([command, { description, args }]) => ({
    command,
    name: command,
    description,
    args: [...args],
    context: 'none',
    tools: [],
    showAsQuickAction: false,
    instructions: '',
    source: 'builtin',
  }),
);
const isClientCommand = (cmd: string): cmd is ClientCommand => cmd in CLIENT_COMMANDS;

const skillUsage = (s: Skill): string => usageOf(s.command, s.args);

export { useSkillsForContext };

export default function Composer({ autoFocus = false }: { autoFocus?: boolean }) {
  const {
    send,
    stop,
    newChat,
    clearChat,
    renameChat,
    activeChat,
    running,
    draft: text,
    setDraft: setText,
  } = useAgent();
  const skills = useSkillsForContext();
  const { incident, worklog } = useAiConfig();
  const { page, procedure, stepIndex } = useCurrentPage();
  const log = useWorklog();
  const history = useHistory();
  const clientItems = useMemo(
    () =>
      CLIENT_COMMAND_ITEMS.filter((c) =>
        clientCommandAvailable(c.command, {
          incident: incident.enabled,
          worklog: worklog.enabled,
        }),
      ),
    [incident.enabled, worklog.enabled],
  );
  const [active, setActive] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const [queueFull, setQueueFull] = useState(false);
  const [helpShown, setHelpShown] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const slashQuery = /^\/([a-z0-9-]*)$/.exec(text)?.[1];
  const menu =
    slashQuery !== undefined
      ? [...skills, ...clientItems].filter((s) => s.command.startsWith(slashQuery))
      : [];
  const menuOpen = menu.length > 0;

  const submit = () => {
    const value = text.trim();
    if (!value) return;
    const m = /^\/([a-z-]+)(?:\s+([\s\S]*))?$/.exec(value);
    const cmd = m?.[1];
    if (cmd && isClientCommand(cmd) && clientItems.some((c) => c.command === cmd)) {
      const arg = m?.[2]?.trim() ?? '';
      if (cmd === 'help') {
        // Local only: the catalog is built in the browser; nothing is sent anywhere.
        setHelpShown(true);
        setHint(null);
        setText('');
        return;
      }
      if (cmd === 'escalate') {
        const { kind, to } = parseEscalate(arg);
        const open = incidents.active();
        if (!to) {
          setHint('Usage: /escalate [vendor|tier|team|mgmt] <who, case number…>');
          return;
        }
        if (!open) {
          setHint('No incident is open. Use /incident <title> to declare one.');
          return;
        }
        incidents.update(open.id, (i) => addEscalation(i, { kind, to }, incidents.actor()));
        setHint(
          `Escalation to ${to} (${ESCALATION_KIND_LABEL[kind].toLowerCase()}) logged. Add the case number and contact on the incident page.`,
        );
        setText('');
        return;
      }
      if (cmd === 'done' || cmd === 'skip') {
        const r = milestoneCommand(incidents.active(), cmd, arg);
        setHint(r.hint);
        if (r.ok) setText('');
        return;
      }
      if (cmd === 'pin') {
        const open = incidents.active();
        if (!open) {
          setHint('No incident is open. Use /incident <title> to declare one.');
          return;
        }
        if (!page) {
          setHint('Open a docs page first; /pin adds the page you are on.');
          return;
        }
        incidents.pin(
          {
            url: page.url,
            title: page.title,
            kind: pageKind(page),
            commit: page.commit,
            lastUpdatedAt: page.lastUpdatedAt,
          },
          open.id,
        );
        setHint(`“${page.title}” added to ${open.ref}'s Procedures tab.`);
        setText('');
        return;
      }
      if (cmd === 'output') {
        // The raw text after "/output", keeping its line breaks.
        const raw = value.replace(/^\/output\s*/, '');
        if (!raw.trim()) {
          setHint('Usage: /output <pasted command output>');
          return;
        }
        if (!page) {
          setHint('Open the docs page the command is from; /output records it there.');
          return;
        }
        const inc = incidents.active();
        const useRuns = worklog.enabled && Boolean(procedure?.steps?.length);
        const r = saveProcessNote({
          kind: 'output',
          text: raw,
          page,
          stepN: stepIndex || undefined,
          procedure,
          inc,
          ...(useRuns && procedure ? { log, run: log.currentFor(procedure.url) } : {}),
        });
        if (!r.incident && !r.run) {
          setHint(
            'No incident is open and this page is not part of a procedure, so there is nowhere to record it.',
          );
          return;
        }
        setHint(
          `Output recorded on “${page.title}”${r.incident && inc ? ` in ${inc.ref}` : ''}${r.run ? `${r.incident ? ' and' : ' in'} the work log` : ''}.`,
        );
        setText('');
        return;
      }
      if (cmd === 'note') {
        const parsed = parseNote(arg);
        if (!parsed.text) {
          setHint('Usage: /note <text>. Start with m:, c:, r:… to set the category.');
          return;
        }
        if (!incidents.log({ ...parsed, source: 'human' })) {
          setHint('No incident is open. Use /incident <title> to declare one.');
          return;
        }
        setHint(`Logged to the incident timeline as ${CATEGORY_LABEL[parsed.category]}.`);
        setText('');
        return;
      }
      if (cmd === 'incident') {
        const open = incidents.active();
        if (open && !arg) {
          history.push(`${incident.route}?id=${encodeURIComponent(open.id)}`);
          setText('');
          return;
        }
        if (open) {
          setHint(`${open.ref} is still open. Close it or leave incident mode on its page first.`);
          return;
        }
        const title = arg || (activeChat.title !== DEFAULT_TITLE ? activeChat.title : 'Outage');
        const inc = incidents.declare({ title, chatId: activeChat.id });
        setHint(`${inc.ref} declared; this chat is linked to it. Log notes with /note <text>.`);
        setText('');
        return;
      }
      if (cmd === 'rename' && !arg) {
        setHint('Usage: /rename <title>');
        return;
      }
      if (cmd === 'clear') clearChat(); // also stops a running answer
      if (cmd === 'new') newChat(arg || undefined);
      if (cmd === 'rename') renameChat(activeChat.id, arg);
      setHint(null);
      setText('');
      return;
    }
    // While an answer runs, send() queues the question (one deep); nothing is dropped.
    let result: SendResult;
    if (value.startsWith('/')) {
      const parsed = parseSlashCommand(value, skills);
      if (!parsed) {
        setHint(
          `Unknown command. Available: ${[...skills, ...clientItems].map((s) => '/' + s.command).join(', ')}`,
        );
        return;
      }
      if (parsed.missing.length) {
        setHint(`Usage: ${skillUsage(parsed.skill)} (missing ${parsed.missing.join(', ')})`);
        return;
      }
      result = send({
        display: value,
        text: parsed.rest || `Run "${parsed.skill.name}".`,
        skill: parsed.skill,
        skillArgs: parsed.args,
      });
    } else {
      result = send({ display: value, text: value });
    }
    if (result === 'queueFull') {
      setQueueFull(true); // keep the text so nothing is lost
      return;
    }
    setQueueFull(false);
    setHint(null);
    setText('');
  };

  const pick = (s: Skill) => {
    setText(`/${s.command}${s.args.length ? ' ' : ''}`);
    setActive(0);
    if (!s.args.length) setHint(`Press Enter to run ${s.name}`);
    else setHint(`Usage: ${skillUsage(s)}`);
    ref.current?.focus();
  };

  return (
    <div className={styles.composerWrap}>
      {menuOpen && (
        // Arrow keys in the textarea move the active option (aria-activedescendant).
        // The list is focusable too, so a long one can be scrolled from the keyboard:
        // a textarea can't own a combobox popup, so axe needs this.
        <ul
          id={listId}
          role="listbox"
          tabIndex={0}
          className={styles.slashMenu}
          aria-label="Skills"
        >
          {menu.map((s, i) => (
            <li
              key={s.command}
              id={`${listId}-${i}`}
              ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(s);
              }}
            >
              <span className={styles.slashCmd}>
                {s.icon ? `${s.icon} ` : ''}
                {skillUsage(s)}
              </span>
              <span className={styles.slashDesc}>{s.description}</span>
            </li>
          ))}
        </ul>
      )}
      {helpShown && (
        <section className={styles.helpInline} aria-label="Commands and shortcuts">
          <div className={styles.helpInlineScroll} tabIndex={0}>
            <HelpList headingLevel={3} />
          </div>
          <Button variant="ghost" onClick={() => setHelpShown(false)}>
            Close help
          </Button>
        </section>
      )}
      {hint && <div className={styles.composerHint}>{hint}</div>}
      {queueFull && (
        <div className={styles.composerError} role="alert">
          One question is already queued. Remove it or wait for the answer, then send this one.
        </div>
      )}
      <SecretWarning
        text={text}
        where="It is masked before it goes to the model, but the chat keeps what you typed."
        onMask={() => setText(maskSecrets(text))}
      />
      <form
        className={styles.composer}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          ref={ref}
          rows={1}
          data-ai-agent-composer
          value={text}
          placeholder={
            skills.length ? 'Ask about the docs, or type / for skills' : 'Ask about the docs'
          }
          aria-label="Message the docs agent"
          aria-controls={menuOpen ? listId : undefined}
          aria-activedescendant={menuOpen && menu[active] ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          onChange={(e) => {
            setText(e.target.value);
            setQueueFull(false);
            setActive(0);
            if (!e.target.value.startsWith('/')) setHint(null);
          }}
          onKeyDown={(e) => {
            if (menuOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              const d = e.key === 'ArrowDown' ? 1 : -1;
              setActive((a) => (a + d + menu.length) % menu.length);
            } else if (menuOpen && (e.key === 'Tab' || e.key === 'Enter') && menu[active]) {
              const s = menu[active];
              if (
                e.key === 'Enter' &&
                `/${s.command}` === text.trim() &&
                !s.args.some((a) => a.required)
              ) {
                e.preventDefault();
                submit();
              } else {
                e.preventDefault();
                pick(s);
              }
            } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        {running ? (
          <>
            {text.trim() && (
              <button type="submit" className={styles.iconButton} aria-label="Queue question">
                <SendIcon />
              </button>
            )}
            <button
              type="button"
              className={styles.iconButton}
              onClick={stop}
              aria-label="Stop generating"
            >
              <StopIcon />
            </button>
          </>
        ) : (
          <button
            type="submit"
            className={styles.iconButton}
            aria-label="Send"
            disabled={!text.trim()}
          >
            <SendIcon />
          </button>
        )}
      </form>
    </div>
  );
}
