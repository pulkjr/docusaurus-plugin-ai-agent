import type { Incident } from './incident.js';
import { findRule, milestoneRulesOf, needsSentText } from './milestoneRules.js';
import { incidents } from './useIncidents.js';

/**
 * `/done <milestone> [note]` and `/skip <milestone> <reason>`, shared by the
 * chat composer and the team room. Returns the hint to show.
 */
export function milestoneCommand(
  inc: Incident | undefined,
  cmd: 'done' | 'skip',
  arg: string,
): { ok: boolean; hint: string } {
  if (!inc)
    return { ok: false, hint: 'No incident is open. Use /incident <title> to declare one.' };
  const rules = milestoneRulesOf(inc);
  const names = rules.map((r) => r.label.toLowerCase()).join(', ');
  if (!rules.length) return { ok: false, hint: 'This incident has no milestones.' };
  const found = findRule(rules, arg);
  if (!found) {
    return {
      ok: false,
      hint: `Usage: /${cmd} <milestone>${cmd === 'skip' ? ' <reason>' : ' [note]'}. Milestones: ${names}.`,
    };
  }
  if (cmd === 'skip' && !found.rest) {
    return { ok: false, hint: `Say why: /skip ${found.rule.label.toLowerCase()} <reason>` };
  }
  // A comms milestone is only done with the text that was sent (plan D2).
  const sentText = cmd === 'done' && needsSentText(found.rule);
  if (sentText && !found.rest) {
    return {
      ok: false,
      hint: `Attach the sent text: /done ${found.rule.label.toLowerCase()} <the text you sent>`,
    };
  }
  if (!incidents.actor()) return { ok: false, hint: 'Set your name on the incident page first.' };
  const ok = incidents.markMilestone(
    inc.id,
    found.rule.id,
    cmd === 'done' ? 'done' : 'waived',
    sentText ? undefined : found.rest || undefined,
    sentText ? found.rest : undefined,
  );
  return ok
    ? {
        ok,
        hint: `${found.rule.label} ${cmd === 'done' ? 'marked done' : 'skipped'} on the incident timeline.`,
      }
    : { ok, hint: 'Could not record it.' };
}
