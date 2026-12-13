import { useEffect, useState } from 'react';

export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export const incidentHref = (route: string, id: string) => `${route}?id=${encodeURIComponent(id)}`;

/** The incident page on its team tab, optionally on one member. */
export const teamHref = (route: string, id: string, persona?: string) =>
  `${incidentHref(route, id)}&tab=team${persona ? `&p=${encodeURIComponent(persona)}` : ''}`;

/** Downloads (and masks) text; JSON goes through `downloadJson`. */
export { downloadText as download } from '../../client/outbound.js';
