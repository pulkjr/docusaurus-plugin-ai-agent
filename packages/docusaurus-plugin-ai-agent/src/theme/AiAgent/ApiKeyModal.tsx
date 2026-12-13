import React, { useEffect, useId, useRef, useState } from 'react';
import Link from '@docusaurus/Link';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import { keyStore } from '../../client/keyStore.js';
import { checkKey, listModels } from '../../client/llm/chatClient.js';
import { toApiError } from '../../client/llm/errors.js';
import { KeyIcon } from './icons.js';
import Button from './Button.js';
import styles from './styles.module.css';

/**
 * Onboarding / key management dialog. The key is validated with GET /models
 * and then stored in localStorage with no expiry.
 */
export default function ApiKeyModal() {
  const config = useAiConfig();
  const { keyModalOpen, closeKeyModal, apiKey, retry } = useAgent();
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<{
    kind: 'idle' | 'checking' | 'error' | 'warn';
    msg?: string;
  }>({
    kind: 'idle',
  });
  const [confirmForget, setConfirmForget] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (keyModalOpen && !d.open) {
      setValue('');
      setStatus({ kind: 'idle' });
      setConfirmForget(false);
      d.showModal();
    } else if (!keyModalOpen && d.open) d.close();
  }, [keyModalOpen]);

  if (!config.aiEnabled || !config.endpoint) return null;

  const save = async (skipCheck = false) => {
    const key = value.trim();
    if (!key) return;
    if (!skipCheck) {
      setStatus({ kind: 'checking' });
      try {
        const conn = {
          endpoint: config.endpoint!,
          apiKey: key,
          keyLockedMatcher: config.keyLockedMatcher,
        };
        if (config.apiKeyCheckPath !== '/models') await checkKey(conn, config.apiKeyCheckPath);
        const models = await listModels(conn);
        if (config.chatModel && models.length && !models.some((m) => m.id === config.chatModel)) {
          setStatus({
            kind: 'warn',
            msg: `Key accepted, but the default model "${config.chatModel}" is not in your model list. You can pick another model on the chat page.`,
          });
        }
      } catch (err) {
        const e = toApiError(err);
        if (e.kind === 'keyLocked') {
          // A locked key is still the right key: save it, the user unlocks it on the proxy.
          keyStore.setKey(key);
          setStatus({
            kind: 'warn',
            msg: 'Key saved, but it is currently locked. Unlock it on the API proxy before asking questions.',
          });
          return;
        }
        setStatus({ kind: 'error', msg: e.message });
        return;
      }
    }
    keyStore.setKey(key);
    closeKeyModal(true);
    retry(); // re-send a request that was waiting for a key, if any
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.modal}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closeKeyModal(true);
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2 id={titleId}>
          <KeyIcon size={20} /> {apiKey ? 'Manage your API key' : 'Enable the docs agent'}
        </h2>
        <p>
          The agent answers questions using this site&apos;s documentation and the LLM endpoint{' '}
          <code>{config.endpoint}</code>. Your personal API key is stored only in this browser
          (local storage) and is sent only to that endpoint. Search works without a key.
        </p>
        {config.apiKeyHelpUrl && (
          <p>
            <Link to={config.apiKeyHelpUrl} onClick={() => closeKeyModal(true)}>
              How do I get or unlock an API key?
            </Link>
          </p>
        )}
        {apiKey && (
          <p className={styles.muted}>
            A key is saved ({`••••${apiKey.slice(-4)}`}). Enter a new one to replace it.
          </p>
        )}
        <label className={styles.field}>
          <span>API key</span>
          <input
            className={styles.control}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="sk-…"
            autoFocus
          />
        </label>
        {status.kind === 'error' && (
          <p className={styles.errorText} role="alert">
            {status.msg}{' '}
            <Button variant="link" onClick={() => void save(true)}>
              Save anyway
            </Button>
          </p>
        )}
        {status.kind === 'warn' && (
          <p className={styles.warnText} role="status">
            {status.msg}
          </p>
        )}
        <div className={styles.modalActions}>
          {apiKey &&
            (confirmForget ? (
              <span className={styles.confirm}>
                Forget the saved key?
                <Button
                  variant="danger"
                  onClick={() => {
                    keyStore.forgetKey();
                    setConfirmForget(false);
                  }}
                >
                  Forget key
                </Button>
                <Button onClick={() => setConfirmForget(false)}>Keep key</Button>
              </span>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmForget(true)}>
                Forget key
              </Button>
            ))}
          <span className={styles.spacer} />
          <Button onClick={() => closeKeyModal(true)}>
            {apiKey ? 'Close' : 'Continue without AI'}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!value.trim() || status.kind === 'checking'}
          >
            {status.kind === 'checking' ? 'Checking…' : 'Save key'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
