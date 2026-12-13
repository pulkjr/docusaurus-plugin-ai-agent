import { useMemo } from 'react';
import { useAiConfig } from '../../client/config.js';
import { useCurrentPage } from '../../client/hooks.js';
import { availableSkills } from '../../client/skills/render.js';
import type { Skill } from '../../shared/types.js';

/** The skills offered on the page you are on. */
export function useSkillsForContext(): Skill[] {
  const { skills } = useAiConfig();
  const { page, procedure } = useCurrentPage();
  return useMemo(
    () => availableSkills(skills, { hasPage: Boolean(page), hasProcedure: Boolean(procedure) }),
    [skills, page, procedure],
  );
}
