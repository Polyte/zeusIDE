import type { Chunk } from './types';
import { languageForPath } from './util';

export interface ChunkInput {
  /** File path relative to root (forward slashes). */
  filePath: string;
  /** Full file contents (decoded text). */
  content: string;
  /** Optional explicit language id; otherwise inferred from the extension. */
  language?: string;
}

/**
 * Pluggable chunking strategy. The shipped default is {@link LineWindowChunker}
 * (no native deps). A future tree-sitter AST chunker can implement this same
 * interface and be swapped in without touching the indexer. See INDEXER-NOTES.md.
 */
export interface Chunker {
  chunk(input: ChunkInput): Chunk[];
}

export interface LineWindowOptions {
  /** Lines per chunk window. Default: 60. */
  windowLines?: number;
  /** Overlapping lines shared between consecutive chunks. Default: 15. */
  overlapLines?: number;
}

/**
 * Overlapping fixed-size line-window chunker.
 *
 * Invariants (verified by tests):
 *  - Chunk N and chunk N+1 share exactly `overlapLines` lines (except the last).
 *  - For every chunk, `Buffer.from(content).slice(startByte, endByte)` equals
 *    `Buffer.from(chunk.text)` — byte offsets and text correspond exactly.
 *  - startLine/endLine are 1-based inclusive and strictly within the file.
 */
export class LineWindowChunker implements Chunker {
  readonly windowLines: number;
  readonly overlapLines: number;

  constructor(opts: LineWindowOptions = {}) {
    this.windowLines = opts.windowLines ?? 60;
    this.overlapLines = opts.overlapLines ?? 15;
    if (this.windowLines < 1) {
      throw new Error('LineWindowChunker: windowLines must be >= 1');
    }
    if (this.overlapLines < 0) {
      throw new Error('LineWindowChunker: overlapLines must be >= 0');
    }
    if (this.overlapLines >= this.windowLines) {
      throw new Error('LineWindowChunker: overlapLines must be < windowLines');
    }
  }

  chunk(input: ChunkInput): Chunk[] {
    const { content, filePath } = input;
    const language = input.language ?? languageForPath(filePath);
    if (content.length === 0) return [];

    // Character start index of each physical line (0-based line -> char index).
    const lineStartChar: number[] = [0];
    for (let i = 0; i < content.length; i++) {
      if (content.charCodeAt(i) === 10 /* \n */) {
        lineStartChar.push(i + 1);
      }
    }
    // Byte offset of each line start (cumulative UTF-8 bytes, incl terminators).
    const lineStartByte: number[] = new Array(lineStartChar.length);
    let acc = 0;
    for (let l = 0; l < lineStartChar.length; l++) {
      lineStartByte[l] = acc;
      const startChar = lineStartChar[l]!;
      const endChar = l + 1 < lineStartChar.length ? lineStartChar[l + 1]! : content.length;
      acc += Buffer.byteLength(content.slice(startChar, endChar), 'utf8');
    }
    const totalBytes = acc;

    // Number of logical lines: drop the phantom empty line after a trailing \n.
    let lineCount = lineStartChar.length;
    if (content.charCodeAt(content.length - 1) === 10) {
      lineCount -= 1;
    }
    if (lineCount < 1) return [];

    const step = this.windowLines - this.overlapLines;
    const chunks: Chunk[] = [];

    for (let s = 0; s < lineCount; s += step) {
      const e = Math.min(s + this.windowLines - 1, lineCount - 1);
      const startChar = lineStartChar[s]!;
      const endChar = e + 1 < lineStartChar.length ? lineStartChar[e + 1]! : content.length;
      const text = content.slice(startChar, endChar);
      const startByte = lineStartByte[s]!;
      const endByte = e + 1 < lineStartChar.length ? lineStartByte[e + 1]! : totalBytes;

      chunks.push({
        filePath,
        language,
        startLine: s + 1,
        endLine: e + 1,
        startByte,
        endByte,
        text,
      });

      if (e === lineCount - 1) break; // last window reached
    }

    return chunks;
  }
}
