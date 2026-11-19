/**
 * Low-level streaming helpers shared by provider adapters. These are pure and
 * transport-agnostic: they operate on an AsyncIterable<Uint8Array>, so they can
 * be fed either a live `fetch` Response body or a recorded fixture, which is
 * exactly what the parser unit tests exercise.
 */

/** Adapt a web ReadableStream (e.g. `fetch` Response.body) to byte chunks. */
export async function* readableToBytes(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<Uint8Array> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Build a byte stream from a string, split into `chunkSize`-byte pieces.
 * Used by tests to simulate arbitrary network fragmentation (including splits
 * in the middle of a line or a multi-byte UTF-8 character). */
export async function* stringToBytes(
  s: string,
  chunkSize = 16,
): AsyncIterable<Uint8Array> {
  const bytes = new TextEncoder().encode(s);
  for (let i = 0; i < bytes.length; i += chunkSize) {
    yield bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
  }
}

/** Decode bytes and yield complete `\n`-terminated lines (CR stripped). The
 * trailing partial line, if any, is yielded at end-of-stream. */
export async function* byteLines(
  src: AsyncIterable<Uint8Array>,
): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of src) {
    buf += decoder.decode(chunk, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      let line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      yield line;
    }
  }
  buf += decoder.decode();
  if (buf.length > 0) {
    if (buf.endsWith('\r')) buf = buf.slice(0, -1);
    yield buf;
  }
}

/**
 * Parse an OpenAI-style SSE stream and yield each event's decoded JSON payload.
 * Events are separated by blank lines; a single event may carry multiple
 * `data:` lines (per the SSE spec they are joined with `\n`). The sentinel
 * `data: [DONE]` terminates the stream and is not yielded. Non-JSON `data`
 * payloads are skipped defensively.
 */
export async function* parseSSE(
  src: AsyncIterable<Uint8Array>,
): AsyncIterable<unknown> {
  let dataLines: string[] = [];

  async function* flush(): AsyncIterable<unknown> {
    if (dataLines.length === 0) return;
    const payload = dataLines.join('\n');
    dataLines = [];
    if (payload === '[DONE]') return;
    try {
      yield JSON.parse(payload) as unknown;
    } catch {
      /* ignore malformed keep-alive / comment payloads */
    }
  }

  for await (const line of byteLines(src)) {
    if (line === '') {
      yield* flush();
      continue;
    }
    if (line.startsWith(':')) continue; // SSE comment / heartbeat
    if (line.startsWith('data:')) {
      // Spec: a single leading space after the colon is stripped.
      let value = line.slice(5);
      if (value.startsWith(' ')) value = value.slice(1);
      if (value === '[DONE]') {
        dataLines = ['[DONE]'];
        yield* flush();
        return;
      }
      dataLines.push(value);
    }
    // other fields (event:, id:, retry:) are ignored for our purposes
  }
  // End of stream: flush any buffered event not followed by a blank line.
  yield* flush();
}

/** Parse NDJSON (newline-delimited JSON, as emitted by Ollama) and yield one
 * decoded object per non-empty line. */
export async function* parseNDJSON(
  src: AsyncIterable<Uint8Array>,
): AsyncIterable<unknown> {
  for await (const line of byteLines(src)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    try {
      yield JSON.parse(trimmed) as unknown;
    } catch {
      /* skip malformed lines */
    }
  }
}
