/**
 * Incremental Server-Sent Events parser. Feed it decoded text; it yields the
 * `data:` payload of each complete event.
 */
export class SseParser {
  private buffer = '';

  push(text: string): string[] {
    this.buffer += text.replace(/\r\n?/g, '\n');
    const events: string[] = [];
    let idx: number;
    while ((idx = this.buffer.indexOf('\n\n')) !== -1) {
      const raw = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      const data = raw
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) events.push(data);
    }
    return events;
  }

  /** Flush a trailing event that was not terminated by a blank line. */
  end(): string[] {
    const rest = this.buffer;
    this.buffer = '';
    return rest.trim() ? this.push(rest + '\n\n') : [];
  }
}
