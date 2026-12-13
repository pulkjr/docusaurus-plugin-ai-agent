import React, { useEffect, useId, useState } from 'react';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import { listModels } from '../../client/llm/chatClient.js';
import { toApiError } from '../../client/llm/errors.js';
import styles from './styles.module.css';

/** Model picker for the chat page; options come from GET /models (optionally allow-listed). */
export default function ModelSelect() {
  const config = useAiConfig();
  const { apiKey, model, setModel } = useAgent();
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    if (!apiKey || !config.endpoint) return;
    const ctrl = new AbortController();
    listModels(
      { endpoint: config.endpoint, apiKey, keyLockedMatcher: config.keyLockedMatcher },
      ctrl.signal,
    ).then(
      (list) => {
        let ids = list.map((m) => m.id);
        if (config.modelAllowlist?.length)
          ids = ids.filter((m) => config.modelAllowlist!.includes(m));
        setModels(ids);
        setError(null);
      },
      (err) => {
        const e = toApiError(err);
        if (e.kind !== 'aborted')
          setError(e.kind === 'keyLocked' ? 'Key locked' : 'Could not load models');
      },
    );
    return () => ctrl.abort();
  }, [apiKey, config.endpoint, config.keyLockedMatcher, config.modelAllowlist]);

  const options = models.includes(model) || !model ? models : [model, ...models];
  return (
    <span className={styles.modelSelect}>
      <label htmlFor={id}>Model</label>
      <select
        className={styles.control}
        id={id}
        value={model}
        disabled={!apiKey || !options.length}
        onChange={(e) => setModel(e.target.value === config.chatModel ? null : e.target.value)}
      >
        {!options.length && <option value={model}>{model || 'default'}</option>}
        {options.map((m) => (
          <option key={m} value={m}>
            {m}
            {m === config.chatModel ? ' (default)' : ''}
          </option>
        ))}
      </select>
      {error && <span className={styles.muted}>{error}</span>}
    </span>
  );
}
