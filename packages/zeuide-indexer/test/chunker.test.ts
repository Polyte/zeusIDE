import { describe, expect, it } from 'vitest';
import { LineWindowChunker } from '../src/chunker';

function makeLines(n: number): string {
  // "line1\nline2\n...\nlineN\n"
  return Array.from({ length: n }, (_, i) => `line${i + 1}`).join('\n') + '\n';
}

describe('LineWindowChunker', () => {
  it('produces overlapping windows with correct line boundaries', () => {
    const chunker = new LineWindowChunker({ windowLines: 10, overlapLines: 3 });
    const content = makeLines(25);
    const chunks = chunker.chunk({ filePath: 'a.ts', content });

    // step = 7; starts at lines 1, 8, 15, 22 -> 4 chunks.
    expect(chunks.map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 10],
      [8, 17],
      [15, 24],
      [22, 25],
    ]);

    // Consecutive chunks overlap by exactly overlapLines (3) lines.
    for (let i = 1; i < chunks.length - 1; i++) {
      const prev = chunks[i - 1]!;
      const cur = chunks[i]!;
      const overlap = prev.endLine - cur.startLine + 1;
      expect(overlap).toBe(3);
    }
  });

  it('keeps byte offsets consistent with chunk text (UTF-8, incl. multibyte)', () => {
    const chunker = new LineWindowChunker({ windowLines: 3, overlapLines: 1 });
    const content = 'héllo\nwörld\nΩmega\nfour\nfive\n';
    const buf = Buffer.from(content, 'utf8');
    const chunks = chunker.chunk({ filePath: 'u.ts', content });

    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      // The byte range must slice back to exactly the chunk text.
      const sliced = buf.subarray(c.startByte, c.endByte).toString('utf8');
      expect(sliced).toBe(c.text);
    }
    // First chunk starts at byte 0.
    expect(chunks[0]!.startByte).toBe(0);
    // Last chunk ends at the end of the buffer.
    expect(chunks[chunks.length - 1]!.endByte).toBe(buf.length);
  });

  it('infers language from extension', () => {
    const chunker = new LineWindowChunker();
    expect(chunker.chunk({ filePath: 'x.py', content: 'print(1)\n' })[0]!.language).toBe('python');
    expect(chunker.chunk({ filePath: 'x.rs', content: 'fn main(){}\n' })[0]!.language).toBe('rust');
    expect(chunker.chunk({ filePath: 'x.unknownext', content: 'z\n' })[0]!.language).toBe('plaintext');
  });

  it('handles a file with no trailing newline', () => {
    const chunker = new LineWindowChunker({ windowLines: 5, overlapLines: 2 });
    const content = 'a\nb\nc';
    const chunks = chunker.chunk({ filePath: 'n.ts', content });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.startLine).toBe(1);
    expect(chunks[0]!.endLine).toBe(3);
    expect(chunks[0]!.text).toBe('a\nb\nc');
  });

  it('returns no chunks for empty content', () => {
    const chunker = new LineWindowChunker();
    expect(chunker.chunk({ filePath: 'e.ts', content: '' })).toEqual([]);
  });

  it('single window when file is smaller than window', () => {
    const chunker = new LineWindowChunker({ windowLines: 100, overlapLines: 10 });
    const chunks = chunker.chunk({ filePath: 's.ts', content: makeLines(5) });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.startLine).toBe(1);
    expect(chunks[0]!.endLine).toBe(5);
  });

  it('rejects invalid overlap/window config', () => {
    expect(() => new LineWindowChunker({ windowLines: 5, overlapLines: 5 })).toThrow();
    expect(() => new LineWindowChunker({ windowLines: 0 })).toThrow();
  });
});
