import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useHistory, useLocation } from '@docusaurus/router';
import { useAiConfig } from './config.js';
import { keyStore } from './keyStore.js';
import {
  findPage,
  findProcedure,
  loadDocsData,
  navigationTarget,
  normalizePath,
  pageText,
} from './data.js';
import {
  autoTitle,
  byRecent,
  CHAT_PREFIX,
  createChatStorage,
  emptyChat,
  isBlank,
  MAX_EXCHANGES,
  newId,
  placeFor,
  samePage,
  type Chat,
  type UiMessage,
} from './chats.js';
import { getSearchClient } from './search/searchClient.js';
import { runAgent } from './llm/agentLoop.js';
import { buildSystemPrompt, type PromptContext } from './llm/prompts.js';
import { createToolImpls, TOOL_DEFINITIONS } from './llm/tools.js';
import { toApiError, type ApiError } from './llm/errors.js';
import { IndexLoadError } from './indexErrors.js';
import { checkKey } from './llm/chatClient.js';
import type { ChatMessage } from './llm/types.js';
import { renderSkill } from './skills/render.js';
import { trackedLabel } from './useWorklog.js';
import { incidents } from './useIncidents.js';
import { incidentContext } from './incidentReport.js';
import { MAX_AGENT_ANSWER, setFields } from './incident.js';
import { AGENT_TOOL_NAMES, type Skill } from '../shared/types.js';
import { onSiteStorage } from './siteStorage.js';
import { recordError } from './diagnostics.js';

/** How often the stored key is re-checked at most (on load and on window focus). */
const KEY_RECHECK_MS = 5 * 60_000;

export type { Chat, Place, ToolActivity, UiMessage } from './chats.js';

export interface SendRequest {
  /** Text shown in the transcript. */
  display: string;
  /** Text sent to the model as the user message. */
  text: string;
  skill?: Skill;
  skillArgs?: Record<string, string>;
  searchSeed?: PromptContext['searchSeed'];
  /** Page the request is about. Pinned at send time so Retry keeps the same context. */
  contextPath?: string;
  /** Procedure step the user was on before a navigating skill moved them. */
  fromStep?: number;
}

export interface AgentContextValue {
  aiEnabled: boolean;
  apiKey: string | null;
  model: string;
  /** Saved chats, most recent first (the active one is always included). */
  chats: Chat[];
  activeChat: Chat;
  /** Chats with an answer in progress, by id. */
  runningIds: Record<string, boolean>;
  messages: UiMessage[];
  running: boolean;
  lastError: ApiError | null;
  panelOpen: boolean;
  keyModalOpen: boolean;
  send: (req: SendRequest) => void;
  stop: () => void;
  retry: () => void;
  /** Start a new chat; the current one stays in the list. */
  newChat: (title?: string) => void;
  /** Remove the messages of the active chat. */
  clearChat: () => void;
  switchChat: (id: string) => void;
  renameChat: (id: string, title: string) => void;
  deleteChat: (id: string) => void;
  setPanelOpen: (open: boolean) => void;
  openKeyModal: () => void;
  closeKeyModal: (dismiss?: boolean) => void;
  setModel: (model: string | null) => void;
  /**
   * Switch to the chat linked to an incident (creating and linking one if
   * needed) and open the agent panel. Optionally send a first request.
   */
  openIncidentChat: (incidentId: string, req?: SendRequest) => void;
  /** Composer draft, shared so quick actions / search can pre-fill it. */
  draft: string;
  setDraft: (text: string) => void;
}

const AgentContext = createContext<AgentContextValue | null>(null);

export function useKey(): string | null {
  return useSyncExternalStore(keyStore.subscribe, keyStore.getKey, () => null);
}

export function useStoredModel(): string | null {
  return useSyncExternalStore(keyStore.subscribe, keyStore.getModel, () => null);
}

interface ChatsState {
  chats: Record<string, Chat>;
  activeId: string;
}

// Deterministic placeholder for server rendering; replaced on hydration.
const BOOT_CHAT: Chat = { ...emptyChat(0), id: 'boot' };
const BOOT: ChatsState = { chats: { boot: BOOT_CHAT }, activeId: 'boot' };
const SAVE_DELAY_MS = 300;

export function AgentProvider({ children }: { children: ReactNode }) {
  const config = useAiConfig();
  const { siteConfig } = useDocusaurusContext();
  const history = useHistory();
  const { pathname } = useLocation();
  const apiKey = useKey();
  const storedModel = useStoredModel();
  const model = storedModel || config.chatModel || '';
  const storage = useMemo(() => createChatStorage(config.chatHistory), [config.chatHistory]);

  const [state, setState] = useState<ChatsState>(BOOT);
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, ApiError | null>>({});
  const [panelOpen, setPanelOpen] = useState(false);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const aborts = useRef(new Map<string, AbortController>());
  const lastRequests = useRef(new Map<string, SendRequest>());
  const dirty = useRef(new Set<string>());
  const hydrated = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const setError = useCallback(
    (id: string, err: ApiError | null) => setErrors((e) => ({ ...e, [id]: err })),
    [],
  );
  const setRunning = useCallback(
    (id: string, on: boolean) =>
      setRunningIds((r) => {
        const next = { ...r };
        if (on) next[id] = true;
        else delete next[id];
        return next;
      }),
    [],
  );

  const updateChat = useCallback((id: string, fn: (c: Chat) => Chat) => {
    setState((s) => {
      const c = s.chats[id];
      if (!c) return s;
      dirty.current.add(id);
      return { ...s, chats: { ...s.chats, [id]: fn(c) } };
    });
  }, []);

  const updateMessage = useCallback(
    (chatId: string, msgId: string, fn: (m: UiMessage) => UiMessage) =>
      updateChat(chatId, (c) => ({
        ...c,
        messages: c.messages.map((m) => (m.id === msgId ? fn(m) : m)),
      })),
    [updateChat],
  );

  // Hydrate saved chats on the client. A tab resumes its own active chat;
  // a fresh tab starts blank and offers recent chats in the empty state.
  useEffect(() => {
    const chats: Record<string, Chat> = {};
    for (const c of storage.loadAll()) chats[c.id] = c;
    const tabActive = storage.getActiveId();
    let activeId = tabActive && chats[tabActive] ? tabActive : '';
    if (!activeId) {
      const fresh = emptyChat();
      chats[fresh.id] = fresh;
      activeId = fresh.id;
    }
    setState({ chats, activeId });
    hydrated.current = true;
  }, [storage]);

  // Persist changed chats (debounced: streaming changes a chat many times a second).
  useEffect(() => {
    if (!hydrated.current || !dirty.current.size) return;
    const flush = () => {
      for (const id of dirty.current) {
        const c = stateRef.current.chats[id];
        if (c) storage.save(c);
      }
      dirty.current.clear();
    };
    const t = setTimeout(flush, SAVE_DELAY_MS);
    window.addEventListener('pagehide', flush);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pagehide', flush);
    };
  }, [state, storage]);

  useEffect(() => {
    if (hydrated.current) storage.setActiveId(state.activeId);
  }, [state.activeId, storage]);

  // Another tab changed or deleted a chat: refresh our copy unless we are writing to it.
  useEffect(() => {
    return onSiteStorage((key) => {
      if (!key?.startsWith(CHAT_PREFIX)) return;
      const id = key.slice(CHAT_PREFIX.length);
      if (aborts.current.has(id)) return;
      const fresh = storage.load(id);
      setState((s) => {
        const chats = { ...s.chats };
        if (fresh) chats[id] = fresh;
        else if (id !== s.activeId) delete chats[id];
        else return s;
        return { ...s, chats };
      });
    });
  }, [storage]);

  // Walking through a procedure moves the active chat's bookmark with you,
  // but visiting unrelated pages (e.g. an outage runbook) does not.
  useEffect(() => {
    const chat = stateRef.current.chats[stateRef.current.activeId];
    const place = chat?.place;
    if (!chat || !place?.procedure || samePage(place.url, pathname)) return;
    const procUrl = place.procedure.url;
    let alive = true;
    void loadDocsData(config.dataPath)
      .then((data) => {
        const next = placeFor(data, pathname);
        if (alive && next?.procedure && samePage(next.procedure.url, procUrl)) {
          updateChat(chat.id, (c) => ({ ...c, place: next, updatedAt: Date.now() }));
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [pathname, config.dataPath, updateChat]);

  // First-visit onboarding.
  useEffect(() => {
    if (
      config.aiEnabled &&
      config.onboarding === 'first-visit' &&
      !keyStore.getKey() &&
      !keyStore.isOnboardingDismissed()
    ) {
      setKeyModalOpen(true);
    }
  }, [config.aiEnabled, config.onboarding]);

  const execute = useCallback(
    async (req: SendRequest, chatId: string) => {
      const key = keyStore.getKey();
      if (!config.aiEnabled || !config.endpoint) return;
      if (!key) {
        lastRequests.current.set(chatId, req);
        setKeyModalOpen(true);
        return;
      }
      const exchanges = stateRef.current.chats[chatId]?.exchanges ?? [];
      lastRequests.current.set(chatId, req);
      setError(chatId, null);
      const userMsg: UiMessage = {
        id: newId(),
        role: 'user',
        content: req.display,
        skill: req.skill?.name,
      };
      const assistantId = newId();
      updateChat(chatId, (c) => ({
        ...c,
        title:
          c.titleSource === 'auto' && !c.messages.some((m) => m.role === 'user')
            ? autoTitle(req.display, req.skill?.name)
            : c.title,
        updatedAt: Date.now(),
        messages: [
          ...c.messages,
          userMsg,
          { id: assistantId, role: 'assistant', content: '', tools: [], pending: true },
        ],
      }));
      setRunning(chatId, true);
      const sentAt = Date.now();
      const controller = new AbortController();
      aborts.current.set(chatId, controller);

      try {
        const data = await loadDocsData(config.dataPath);
        const search = getSearchClient(config.dataPath);
        const path = req.contextPath ?? window.location.pathname;
        const page = findPage(data, path);
        const proc = findProcedure(data, page);
        const place = placeFor(data, path);
        if (place) updateChat(chatId, (c) => ({ ...c, place }));

        const promptCtx: PromptContext = {
          siteTitle: siteConfig.title,
          extra: config.systemPromptExtra,
          searchSeed: req.searchSeed,
        };
        if (page && config.pageContextChars > 0) {
          promptCtx.page = {
            title: page.title,
            url: page.url,
            section: page.section,
            type: page.type,
            text: pageText(data, page, config.pageContextChars),
          };
        }
        if (proc?.procedure.steps) {
          promptCtx.procedure = {
            title: proc.procedure.title,
            url: proc.procedure.url,
            currentStep: proc.stepIndex,
            steps: proc.procedure.steps,
            workingOn: trackedLabel(proc.procedure.url),
          };
        }
        // The chat linked to the open incident sees its timeline, so answers build on
        // what has already been seen and tried.
        const incident = config.incident.enabled ? incidents.active() : undefined;
        const linked = incident && incident.chatId === chatId ? incident : undefined;
        if (linked) promptCtx.incident = incidentContext(linked);
        let toolNames = [...AGENT_TOOL_NAMES];
        if (req.skill) {
          promptCtx.skill = {
            name: req.skill.name,
            instructions: renderSkill(req.skill, {
              args: req.skillArgs ?? {},
              page: page ? { title: page.title, url: page.url, section: page.section } : undefined,
              procedure: proc?.procedure.steps
                ? {
                    title: proc.procedure.title,
                    url: proc.procedure.url,
                    currentStep: proc.stepIndex,
                    totalSteps: proc.procedure.steps.length,
                    fromStep: req.fromStep,
                  }
                : undefined,
              selection: window.getSelection?.()?.toString() || undefined,
              input: req.text,
            }),
          };
          toolNames = req.skill.tools;
        }

        const userWire: ChatMessage = { role: 'user', content: req.text };
        const wire: ChatMessage[] = [
          { role: 'system', content: buildSystemPrompt(promptCtx) },
          ...exchanges.flatMap((e) => e.messages),
          userWire,
        ];
        const impls = createToolImpls({
          search,
          data,
          maxChars: config.toolResultChars,
          contextUrls: [
            ...(page ? [page.url] : []),
            ...(proc?.procedure.steps
              ? [proc.procedure.url, ...proc.procedure.steps.flatMap((s) => (s.url ? [s.url] : []))]
              : []),
          ],
        });
        let sawTool = false;
        let answer = '';
        const added = await runAgent({
          conn: {
            endpoint: config.endpoint,
            apiKey: key,
            keyLockedMatcher: config.keyLockedMatcher,
          },
          model: req.skill?.model || model,
          messages: wire,
          tools: toolNames.map((n) => TOOL_DEFINITIONS[n]),
          impls,
          maxToolRounds: config.maxToolRounds,
          signal: controller.signal,
          onEvent: (e) => {
            if (e.type === 'text') {
              answer += e.delta;
              updateMessage(chatId, assistantId, (m) => ({
                ...m,
                content:
                  (sawTool && m.content && !m.content.endsWith('\n')
                    ? m.content + '\n\n'
                    : m.content) + e.delta,
              }));
              sawTool = false;
            } else if (e.type === 'tool_start') {
              sawTool = true;
              updateMessage(chatId, assistantId, (m) => ({
                ...m,
                tools: [
                  ...(m.tools ?? []),
                  { id: e.id, name: e.name, args: e.args, status: 'running' },
                ],
              }));
            } else if (e.type === 'tool_end') {
              updateMessage(chatId, assistantId, (m) => ({
                ...m,
                tools: m.tools?.map((t) =>
                  t.id === e.id ? { ...t, status: e.ok ? 'ok' : 'error' } : t,
                ),
              }));
            }
          },
        });
        updateMessage(chatId, assistantId, (m) => ({ ...m, pending: false }));
        updateChat(chatId, (c) => ({
          ...c,
          updatedAt: Date.now(),
          exchanges: [...c.exchanges, { messages: [userWire, ...added] }].slice(-MAX_EXCHANGES),
        }));
        lastRequests.current.delete(chatId);
        // Keep the exchange in the incident record: the chat itself is trimmed and expires.
        if (linked) {
          incidents.update(linked.id, (i) =>
            i.closedAt
              ? i
              : {
                  ...i,
                  updatedAt: Date.now(),
                  entries: [
                    ...i.entries,
                    {
                      id: newId(),
                      at: sentAt,
                      recordedAt: Date.now(),
                      actor: incidents.actor() || 'Unknown',
                      category: 'triage',
                      source: 'agent',
                      text: req.display.slice(0, 4000),
                      ...(answer.trim()
                        ? {
                            detail:
                              answer.length > MAX_AGENT_ANSWER
                                ? answer.slice(0, MAX_AGENT_ANSWER - 1) + '…'
                                : answer,
                          }
                        : {}),
                    },
                  ],
                },
          );
        }
      } catch (err) {
        // An index failure is not the LLM's fault: it keeps its own message and is
        // already recorded as source 'index' by loadDocsData.
        const isIndex = err instanceof IndexLoadError;
        const apiErr = toApiError(err); // maps IndexLoadError to kind 'index'
        updateMessage(chatId, assistantId, (m) => ({
          ...m,
          pending: false,
          error: { kind: apiErr.kind, message: apiErr.message },
        }));
        if (apiErr.kind !== 'aborted') {
          if (!isIndex) recordError('agent', apiErr);
          setError(chatId, apiErr);
        }
      } finally {
        setRunning(chatId, false);
        aborts.current.delete(chatId);
      }
    },
    [config, model, siteConfig.title, updateChat, updateMessage, setError, setRunning],
  );

  const send = useCallback(
    (req: SendRequest) => {
      const { activeId, chats } = stateRef.current;
      if (aborts.current.has(activeId)) return;
      const chat = chats[activeId];
      const here = window.location.pathname;
      // From the full-page chat, keep asking about the page this chat is working on.
      const contextPath =
        samePage(here, config.chatPageRoute) && chat?.place ? chat.place.url : here;
      const navigate = req.skill?.navigate;
      if (!navigate) {
        void execute({ ...req, contextPath }, activeId);
        return;
      }
      // Navigating skills (e.g. /next): open the target step first, then ask
      // about it. Resolved once here, so Retry never moves the user again.
      void loadDocsData(config.dataPath)
        .then((data) => {
          const proc = findProcedure(data, findPage(data, contextPath));
          const target = navigationTarget(proc, navigate);
          if (target && normalizePath(target) !== normalizePath(here)) history.push(target);
          return { ...req, contextPath: target ?? contextPath, fromStep: proc?.stepIndex };
        })
        .catch(() => ({ ...req, contextPath }))
        .then((r) => execute(r, activeId));
    },
    [execute, config.dataPath, config.chatPageRoute, history],
  );

  const retry = useCallback(() => {
    const { activeId } = stateRef.current;
    const req = lastRequests.current.get(activeId);
    // A key problem found by the background check: retry means "check again".
    if (!req) return void recheckKey.current(true);
    if (aborts.current.has(activeId)) return;
    // Drop the failed user/assistant pair, then re-send with the SAME stored key.
    updateChat(activeId, (c) => {
      const msgs = [...c.messages];
      if (msgs.at(-1)?.role === 'assistant' && msgs.at(-1)?.error) msgs.pop();
      if (msgs.at(-1)?.role === 'user') msgs.pop();
      return { ...c, messages: msgs };
    });
    void execute(req, activeId);
  }, [execute, updateChat]);

  const stop = useCallback(() => aborts.current.get(stateRef.current.activeId)?.abort(), []);

  const forget = useCallback(
    (id: string) => {
      aborts.current.get(id)?.abort();
      lastRequests.current.delete(id);
      setError(id, null);
    },
    [setError],
  );

  const newChat = useCallback((title?: string) => {
    const t = title?.trim();
    setState((s) => {
      const cur = s.chats[s.activeId];
      // Reuse an untouched chat instead of stacking empty ones.
      if (cur && isBlank(cur) && !aborts.current.has(cur.id)) {
        if (!t) return s;
        dirty.current.add(cur.id);
        return { ...s, chats: { ...s.chats, [cur.id]: { ...cur, title: t, titleSource: 'user' } } };
      }
      const fresh = emptyChat(Date.now(), t);
      if (t) dirty.current.add(fresh.id);
      return { chats: { ...s.chats, [fresh.id]: fresh }, activeId: fresh.id };
    });
  }, []);

  const switchChat = useCallback((id: string) => {
    setState((s) => {
      if (!s.chats[id] || id === s.activeId) return s;
      const chats = { ...s.chats };
      const leaving = chats[s.activeId];
      if (leaving && isBlank(leaving)) delete chats[leaving.id];
      return { chats, activeId: id };
    });
  }, []);

  const renameChat = useCallback(
    (id: string, title: string) => {
      const t = title.trim();
      if (t) updateChat(id, (c) => ({ ...c, title: t.slice(0, 80), titleSource: 'user' }));
    },
    [updateChat],
  );

  const clearChat = useCallback(() => {
    const id = stateRef.current.activeId;
    forget(id);
    updateChat(id, (c) => ({
      ...c,
      title: c.titleSource === 'user' ? c.title : BOOT_CHAT.title,
      messages: [],
      exchanges: [],
      updatedAt: Date.now(),
    }));
  }, [forget, updateChat]);

  const deleteChat = useCallback(
    (id: string) => {
      forget(id);
      storage.remove(id);
      dirty.current.delete(id);
      setState((s) => {
        const chats = { ...s.chats };
        delete chats[id];
        if (id !== s.activeId) return { ...s, chats };
        const fresh = emptyChat();
        return { chats: { ...chats, [fresh.id]: fresh }, activeId: fresh.id };
      });
    },
    [forget, storage],
  );

  const openIncidentChat = useCallback(
    (incidentId: string, req?: SendRequest) => {
      const inc = incidents.get(incidentId);
      if (!inc) return;
      const title = `${inc.ref}: ${inc.title}`.slice(0, 80);
      const cur = stateRef.current;
      const existing = inc.chatId ? cur.chats[inc.chatId] : undefined;
      let chatId: string;
      if (existing) {
        chatId = existing.id;
        if (cur.activeId !== chatId) switchChat(chatId);
      } else {
        const active = cur.chats[cur.activeId];
        // Reuse an untouched chat rather than stacking empty ones.
        const target =
          active && isBlank(active) && !aborts.current.has(active.id)
            ? { ...active, title, titleSource: 'user' as const }
            : emptyChat(Date.now(), title);
        chatId = target.id;
        dirty.current.add(target.id);
        setState((s) => ({ chats: { ...s.chats, [target.id]: target }, activeId: target.id }));
        incidents.update(inc.id, (i) => setFields(i, { chatId: target.id }));
      }
      setPanelOpen(true);
      if (req && !aborts.current.has(chatId)) {
        void execute({ ...req, contextPath: window.location.pathname }, chatId);
      }
    },
    [execute, switchChat],
  );

  const openKeyModal = useCallback(() => setKeyModalOpen(true), []);
  const closeKeyModal = useCallback((dismiss?: boolean) => {
    if (dismiss) keyStore.dismissOnboarding();
    setKeyModalOpen(false);
  }, []);

  // Re-validate the stored key on load and when the window regains focus (plan A2), so
  // a key locked or revoked overnight shows up before the next question, not after it.
  // The key is never deleted here; the banner offers unlock or replace.
  const lastKeyCheck = useRef(0);
  const recheckKey = useRef<(force?: boolean) => void>(() => undefined);
  useEffect(() => {
    if (!config.aiEnabled || !config.endpoint) return;
    const endpoint = config.endpoint;
    let alive = true;
    const isKeyError = (e: ApiError | null) => e?.kind === 'invalidKey' || e?.kind === 'keyLocked';
    const check = (force = false) => {
      const key = keyStore.getKey();
      if (!key || document.visibilityState === 'hidden') return;
      if (!force && Date.now() - lastKeyCheck.current < KEY_RECHECK_MS) return;
      lastKeyCheck.current = Date.now();
      checkKey(
        { endpoint, apiKey: key, keyLockedMatcher: config.keyLockedMatcher },
        config.apiKeyCheckPath,
      ).then(
        () => {
          if (!alive) return;
          setErrors((e) => Object.fromEntries(Object.entries(e).filter(([, v]) => !isKeyError(v))));
        },
        (err: unknown) => {
          const e = toApiError(err);
          if (alive && isKeyError(e)) {
            recordError('agent', e);
            setError(stateRef.current.activeId, e);
          }
        },
      );
    };
    recheckKey.current = check;
    check(true); // page load, or a new key
    const onFocus = () => check();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [
    config.aiEnabled,
    config.endpoint,
    config.apiKeyCheckPath,
    config.keyLockedMatcher,
    apiKey,
    setError,
  ]);

  // When a key is (re)entered after a send was blocked or failed, clear stale key errors.
  useEffect(() => {
    if (!apiKey) return;
    setErrors((e) =>
      Object.fromEntries(Object.entries(e).filter(([, v]) => v?.kind !== 'invalidKey')),
    );
  }, [apiKey]);

  const activeChat = state.chats[state.activeId] ?? BOOT_CHAT;
  const chats = useMemo(
    () =>
      Object.values(state.chats)
        .filter((c) => c.id === state.activeId || !isBlank(c))
        .sort(byRecent),
    [state.chats, state.activeId],
  );

  const value = useMemo<AgentContextValue>(
    () => ({
      aiEnabled: config.aiEnabled,
      apiKey,
      model,
      chats,
      activeChat,
      runningIds,
      messages: activeChat.messages,
      running: Boolean(runningIds[activeChat.id]),
      lastError: errors[activeChat.id] ?? null,
      panelOpen,
      keyModalOpen,
      send,
      stop,
      retry,
      newChat,
      clearChat,
      switchChat,
      renameChat,
      deleteChat,
      setPanelOpen,
      openKeyModal,
      closeKeyModal,
      setModel: keyStore.setModel,
      openIncidentChat,
      draft,
      setDraft,
    }),
    [
      config.aiEnabled,
      apiKey,
      model,
      chats,
      activeChat,
      runningIds,
      errors,
      panelOpen,
      keyModalOpen,
      send,
      stop,
      retry,
      newChat,
      clearChat,
      switchChat,
      renameChat,
      deleteChat,
      openKeyModal,
      closeKeyModal,
      openIncidentChat,
      draft,
    ],
  );

  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>;
}

export function useAgent(): AgentContextValue {
  const ctx = useContext(AgentContext);
  if (!ctx) throw new Error('useAgent must be used inside <AgentProvider> (theme/Root)');
  return ctx;
}
