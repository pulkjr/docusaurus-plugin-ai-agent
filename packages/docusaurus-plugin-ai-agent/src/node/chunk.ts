import type { ExtractedSection } from './html.js';

export interface RawChunk {
  anchor: string;
  heading: string;
  text: string;
}

/**
 * Split sections into chunks of roughly `maxChars`, preferring paragraph
 * boundaries and never splitting inside a fenced code block.
 */
export function chunkSections(sections: ExtractedSection[], maxChars: number): RawChunk[] {
  const out: RawChunk[] = [];
  for (const section of sections) {
    const blocks = splitBlocks(section.text);
    let buf = '';
    const push = () => {
      const text = buf.trim();
      if (text) out.push({ anchor: section.anchor, heading: section.heading, text });
      buf = '';
    };
    for (const block of blocks) {
      if (buf && buf.length + block.length + 2 > maxChars) push();
      if (block.length > maxChars && !block.startsWith('```')) {
        // Hard-split very long prose blocks on sentence boundaries.
        for (const piece of splitLong(block, maxChars)) {
          if (buf) push();
          buf = piece;
        }
      } else {
        buf = buf ? `${buf}\n\n${block}` : block;
      }
    }
    push();
    if (!section.text && section.heading) {
      out.push({ anchor: section.anchor, heading: section.heading, text: '' });
    }
  }
  return out;
}

function splitBlocks(text: string): string[] {
  const blocks: string[] = [];
  const parts = text.split(/(```[\s\S]*?```)/g);
  for (const part of parts) {
    if (!part.trim()) continue;
    if (part.startsWith('```')) blocks.push(part.trim());
    else
      blocks.push(
        ...part
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter(Boolean),
      );
  }
  return blocks;
}

function splitLong(block: string, maxChars: number): string[] {
  const sentences = block.match(/[^.!?\n]+[.!?]*\s*/g) ?? [block];
  const pieces: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (buf && buf.length + s.length > maxChars) {
      pieces.push(buf.trim());
      buf = '';
    }
    buf += s;
  }
  if (buf.trim()) pieces.push(buf.trim());
  return pieces;
}
