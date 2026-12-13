import React from 'react';

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Wraps matched terms in <mark>. Plain text only; no HTML injection. */
export default function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const clean = terms.filter((t) => t.length > 1);
  if (!clean.length) return <>{text}</>;
  const re = new RegExp(`(${clean.map(escapeRe).join('|')})`, 'gi');
  return (
    <>
      {text
        .split(re)
        .map((part, i) =>
          i % 2 === 1 ? (
            <mark key={i}>{part}</mark>
          ) : (
            <React.Fragment key={i}>{part}</React.Fragment>
          ),
        )}
    </>
  );
}
