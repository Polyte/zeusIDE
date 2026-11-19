/**
 * Stream assembly: drain a {@link ChatRunner} stream of {@link ChatChunk}s
 * into a single {@link AssembledResponse}, reconstructing tool calls from
 * incremental {@link ToolCallDelta}s (accumulating argument fragments by
 * index).
 */
import type {
  AssembledResponse,
  AssembledToolCall,
  ChatChunk,
  ChatUsage,
} from './gateway.js';

export interface DrainHooks {
  onText?: (delta: string) => void;
}

export async function assembleStream(
  stream: AsyncIterable<ChatChunk>,
  hooks: DrainHooks = {},
): Promise<AssembledResponse> {
  let text = '';
  let finishReason: string | null = null;
  let usage: ChatUsage = {};
  const byIndex = new Map<number, { id: string; name: string; args: string }>();

  for await (const chunk of stream) {
    if (chunk.delta) {
      text += chunk.delta;
      hooks.onText?.(chunk.delta);
    }
    if (chunk.toolCalls) {
      for (const d of chunk.toolCalls) {
        const cur = byIndex.get(d.index) ?? { id: '', name: '', args: '' };
        if (d.id) cur.id = d.id;
        if (d.name) cur.name = d.name;
        if (d.argumentsDelta) cur.args += d.argumentsDelta;
        byIndex.set(d.index, cur);
      }
    }
    if (chunk.usage) usage = { ...usage, ...chunk.usage };
    if (chunk.finishReason !== undefined && chunk.finishReason !== null) {
      finishReason = chunk.finishReason;
    }
  }

  const toolCalls: AssembledToolCall[] = [...byIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, v]) => ({
      index,
      id: v.id || `call_${index}`,
      name: v.name,
      arguments: v.args,
    }));

  return { text, toolCalls, finishReason, usage };
}
