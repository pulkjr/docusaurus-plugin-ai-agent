import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from '@docusaurus/Link';
import { useAiConfig } from '../../client/config.js';
import { useServices } from '../../client/useServices.js';
import { isAnotherDialogOpen } from '../../client/focus.js';
import {
  MENU_FILTER_THRESHOLD,
  menuSections,
  serviceHost,
  totalItems,
} from '../../client/servicesFilter.js';
import { IconButton } from './Button.js';
import { ToolsIcon } from './icons.js';
import { ServiceIcon } from './serviceIcons.js';
import ServiceLink from './ServiceLink.js';
import styles from './envTools.module.css';

/**
 * The "Environment tools" navbar menu (plan G2), after the WAI-ARIA menu button
 * pattern: a button with `aria-haspopup="menu"` opens a `role="menu"` of
 * `role="menuitem"` links with a roving focus (arrows, Home, End). Esc closes and
 * returns focus to the button; Tab closes. Hidden unless the services file is ok
 * and lists at least one tool. The filter box (more than 10 tools) sits above the
 * menu, not inside it, because a menu may only contain items and groups.
 */
export default function EnvToolsMenu() {
  const services = useServices();
  const config = useAiConfig();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const focusFirst = useRef(false);
  const menuId = useId();

  const file = services.status === 'ok' ? services.file : null;
  const total = file ? totalItems(file) : 0;
  const showFilter = total > MENU_FILTER_THRESHOLD;
  const sections = useMemo(() => (file ? menuSections(file, q) : []), [file, q]);

  const items = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = (returnFocus: boolean) => {
    setOpen(false);
    setQ('');
    if (returnFocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    if (showFilter && !focusFirst.current) filterRef.current?.focus();
    else items()[0]?.focus();
    focusFirst.current = false;
  }, [open, showFilter]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isAnotherDialogOpen()) {
        e.preventDefault();
        close(true);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  if (!file || total === 0) return null;

  const move = (e: React.KeyboardEvent, from: 'item' | 'filter') => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowDown')
      next = from === 'filter' ? list[0] : list[Math.min(i + 1, list.length - 1)];
    else if (e.key === 'ArrowUp') {
      if (from === 'item' && i <= 0 && showFilter) next = filterRef.current ?? undefined;
      else if (from === 'item') next = list[Math.max(i - 1, 0)];
    } else if (e.key === 'Home' && from === 'item') next = list[0];
    else if (e.key === 'End' && from === 'item') next = list[list.length - 1];
    else return;
    e.preventDefault();
    next?.focus();
  };

  const onPopupKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') close(true); // focus returns to the button, then Tab moves on from there
  };

  return (
    <div className={`navbar__item ${styles.wrap}`} ref={wrapRef}>
      <IconButton
        ref={buttonRef}
        label="Environment tools"
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (open) items()[0]?.focus();
            else {
              focusFirst.current = true;
              setOpen(true);
            }
          }
        }}
      >
        <ToolsIcon size={20} />
      </IconButton>
      {open && (
        <div className={styles.popup} onKeyDown={onPopupKeyDown}>
          {showFilter && (
            <div className={styles.filterBox}>
              <input
                ref={filterRef}
                type="search"
                className={styles.filter}
                aria-label="Filter tools"
                placeholder="Filter tools"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => move(e, 'filter')}
              />
            </div>
          )}
          {sections.length === 0 && <p className={styles.empty}>No tools match.</p>}
          <div
            id={menuId}
            ref={menuRef}
            role="menu"
            aria-label="Environment tools"
            className={styles.menu}
            onKeyDown={(e) => move(e, 'item')}
          >
            {sections.map((s) => (
              <div key={s.id} role="group" aria-labelledby={`${menuId}-${s.id}`}>
                <span id={`${menuId}-${s.id}`} className={styles.groupLabel}>
                  {s.name}
                </span>
                {s.items.map((it) => (
                  <ServiceLink
                    key={it.id}
                    url={it.url}
                    role="menuitem"
                    tabIndex={-1}
                    className={styles.item}
                    onClick={() => close(false)}
                  >
                    <ServiceIcon icon={it.icon} size={18} className={styles.itemIcon} />
                    <span className={styles.itemText}>
                      <span className={styles.itemName}>{it.name}</span>
                      <span className={styles.itemHost}>{serviceHost(it.url)}</span>
                    </span>
                  </ServiceLink>
                ))}
              </div>
            ))}
            <Link
              to={config.servicesRoute}
              role="menuitem"
              tabIndex={-1}
              className={styles.all}
              onClick={() => close(false)}
            >
              All services →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
