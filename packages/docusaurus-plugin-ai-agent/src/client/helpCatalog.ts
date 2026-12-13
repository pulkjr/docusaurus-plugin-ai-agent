/**
 * The one list of what a responder can type or press: slash commands, incident
 * note prefixes and hotkeys. `/help` and the `?` dialog both render it, and a
 * unit test fails when a registered command is missing from it, so help cannot
 * drift from the code.
 *
 * Sources:
 *  - commands: CLIENT_COMMANDS (shared/types.ts) plus the site's skills
 *  - note prefixes: CATEGORIES (incident.ts), as read by parseNote
 *  - hotkeys: HOTKEYS below; each names the file that handles it and a needle
 *    the test looks for there
 */
import { CLIENT_COMMANDS, type Skill, type SkillArg } from '../shared/types.js';
import { CATEGORIES, CATEGORY_LABEL } from './incident.js';

export interface HelpCommand {
  /** "/note <text>" */
  usage: string;
  /** Without the slash. */
  command: string;
  description: string;
  kind: 'browser' | 'skill';
}

export interface HelpPrefix {
  /** "d:" */
  prefix: string;
  label: string;
  /** What the long forms look like: "detection:" or "[detection]". */
  long: string;
}

export interface Hotkey {
  keys: string;
  description: string;
  /** File (under src/) that handles the key. */
  source: string;
  /** Text that file contains for it. */
  needle: string;
  /** Shown only when the site's search hotkeys are on. */
  needsSearchHotkeys?: boolean;
}

export const HOTKEYS: readonly Hotkey[] = [
  {
    keys: '?',
    description: 'Open this list (when you are not typing in a field)',
    source: 'client/helpCatalog.ts',
    needle: "e.key === '?'",
  },
  {
    keys: '/',
    description: 'Jump to the search box (when you are not typing in a field)',
    source: 'theme/SearchBar/index.tsx',
    needle: "e.key === '/'",
    needsSearchHotkeys: true,
  },
  {
    keys: 'Ctrl+K or Cmd+K',
    description: 'Jump to the search box from anywhere',
    source: 'theme/SearchBar/index.tsx',
    needle: "e.key === 'k'",
    needsSearchHotkeys: true,
  },
  {
    keys: 'Enter in search',
    description: 'Open the top result',
    source: 'theme/SearchBar/index.tsx',
    needle: "e.key === 'Enter'",
  },
  {
    keys: 'Shift+Enter in search',
    description: 'Show all results on the search page',
    source: 'theme/SearchBar/index.tsx',
    needle: 'e.shiftKey',
  },
  {
    keys: 'Ctrl+Enter in search',
    description: 'Ask the docs agent instead of searching',
    source: 'theme/SearchBar/index.tsx',
    needle: 'e.ctrlKey || e.metaKey',
  },
  {
    keys: 'Enter in the agent box',
    description: 'Send the question or run the command',
    source: 'theme/AiAgent/Composer.tsx',
    needle: "e.key === 'Enter' && !e.shiftKey",
  },
  {
    keys: 'Shift+Enter in the agent box',
    description: 'New line',
    source: 'theme/AiAgent/Composer.tsx',
    needle: "e.key === 'Enter' && !e.shiftKey",
  },
  {
    keys: 'Up and Down, then Tab or Enter',
    description: 'Pick from the / command list or the search results',
    source: 'theme/AiAgent/Composer.tsx',
    needle: "e.key === 'ArrowDown'",
  },
  {
    keys: 'Ctrl+Enter or Cmd+Enter in a note',
    description: 'Save the note or recorded output you are writing on a page',
    source: 'theme/AiAgent/ProcessAnnotator.tsx',
    needle: "e.key === 'Enter' && (e.ctrlKey || e.metaKey)",
  },
  {
    keys: 'Esc',
    description: 'Close the open panel, list or dialog; cancel a note you are writing',
    source: 'theme/AiAgent/NavbarItem.tsx',
    needle: "e.key === 'Escape'",
  },
];

/** Commands that only make sense with incident mode on. */
const INCIDENT_COMMANDS: readonly string[] = [
  'incident',
  'note',
  'escalate',
  'done',
  'skip',
  'pin',
];

export interface CatalogOptions {
  incident: boolean;
  worklog: boolean;
  searchHotkeys: boolean;
  skills: readonly Skill[];
}

export interface HelpCatalog {
  commands: HelpCommand[];
  prefixes: HelpPrefix[];
  hotkeys: Hotkey[];
}

/** Whether a browser-only command is offered on this site (the Composer uses this too). */
export function clientCommandAvailable(
  command: string,
  o: { incident: boolean; worklog: boolean },
): boolean {
  return (
    (o.incident || !INCIDENT_COMMANDS.includes(command)) &&
    (o.incident || o.worklog || command !== 'output')
  );
}

export function usageOf(command: string, args: readonly SkillArg[]): string {
  return `/${command}${args.map((a) => (a.required ? ` <${a.name}>` : ` [${a.name}]`)).join('')}`;
}

/** The first letter that tells each category apart, as parseNote reads it. */
function shortPrefix(c: string): string {
  return c.slice(0, 1);
}

export function buildHelpCatalog(o: CatalogOptions): HelpCatalog {
  const commands: HelpCommand[] = [
    ...Object.entries(CLIENT_COMMANDS)
      .filter(([command]) => clientCommandAvailable(command, o))
      .map(([command, c]) => ({
        command,
        usage: usageOf(command, c.args),
        description: c.description,
        kind: 'browser' as const,
      })),
    ...o.skills.map((s) => ({
      command: s.command,
      usage: usageOf(s.command, s.args),
      description: s.description,
      kind: 'skill' as const,
    })),
  ];
  const prefixes: HelpPrefix[] = o.incident
    ? CATEGORIES.map((c) => ({
        prefix: `${shortPrefix(c)}:`,
        label: CATEGORY_LABEL[c],
        long: `${c}: or [${c}]`,
      }))
    : [];
  return {
    commands,
    prefixes,
    hotkeys: HOTKEYS.filter((h) => o.searchHotkeys || !h.needsSearchHotkeys).slice(),
  };
}

/**
 * Whether a keydown should open the help dialog: a bare `?` (Shift+/ on most
 * layouts) that no field or other handler wants.
 */
export function isHelpKey(e: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}): boolean {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing)
    return false;
  return !isEditable(e.target);
}

export function isEditable(target: EventTarget | null): boolean {
  const t = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (n: string) => string | null;
  } | null;
  if (!t || typeof t.tagName !== 'string') return false;
  if (t.isContentEditable) return true;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return true;
  const ce = t.getAttribute?.('contenteditable');
  return ce !== null && ce !== undefined && ce !== 'false';
}
