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

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
