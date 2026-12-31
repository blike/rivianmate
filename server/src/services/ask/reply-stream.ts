import { z } from 'zod';

/** One piece of a tool call; loose, as some services attach fields they need back. */
const callPiece = z.looseObject({
  index: z.number().nullish(),
  id: z.string().nullish(),
  function: z
    .object({
      name: z.string().nullish(),
      arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).nullish(),
    })
    .nullish(),
});

const detailPiece = z.looseObject({ type: z.unknown(), index: z.unknown() });

const chunkSchema = z.object({
  error: z.unknown().optional(),
  // Empty in a chunk that only counts tokens.
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullish(),
            reasoning_content: z.string().nullish(),
            reasoning: z.string().nullish(),
            reasoning_details: z.array(detailPiece).nullish(),
            tool_calls: z.array(callPiece).nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .nullish(),
});

type CallPiece = z.infer<typeof callPiece>;
type DetailPiece = z.infer<typeof detailPiece>;

interface Call extends Record<string, unknown> {
  id?: string;
  function: { name: string; arguments: string | Record<string, unknown> };
}

/** What the reply holds so far, told each time more of it arrives. */
export interface ReplySoFar {
  content: string;
  /** Only what this chunk added. */
  thinking: string;
}

/** The server sent something other than a chat completion stream, or an error in one. */
export class ReplyStreamError extends Error {
  constructor(
    message: string,
    /** What the server said went wrong, if it did. */
    public readonly detail?: unknown,
  ) {
    super(message);
  }
}

/** Puts a streamed chat completion back together into the message it would have been. */
export class ReplyStream {
  private buffer = '';
  private content = '';
  private readonly reasoning: { reasoning_content?: string; reasoning?: string } = {};
  private readonly details: DetailPiece[] = [];
  private readonly calls: { index: number | null; call: Call }[] = [];
  private finished = false;

  constructor(private readonly onMore: (soFar: ReplySoFar) => void) {}

  /** Takes the body as it arrives, in pieces of any size. */
  push(text: string): void {
    const lines = (this.buffer + text).split('\n');
    this.buffer = lines.pop()!;
    for (const line of lines) this.line(line);
  }

  /** The whole message, once the body has ended. */
  end() {
    this.line(this.buffer);
    this.buffer = '';
    if (!this.finished) throw new ReplyStreamError('ended early');
    return {
      content: this.content,
      ...this.reasoning,
      ...(this.details.length > 0 ? { reasoning_details: this.details } : {}),
      tool_calls: this.calls.map(({ call }) => call),
    };
  }

  private line(raw: string): void {
    const line = raw.trim();
    // Comments keep the connection open; other fields say nothing here.
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      this.finished = true;
      return;
    }
    if (!data) return;
    let chunk: z.infer<typeof chunkSchema>;
    try {
      chunk = chunkSchema.parse(JSON.parse(data));
    } catch {
      throw new ReplyStreamError('not a chat completion');
    }
    if (chunk.error != null) throw new ReplyStreamError('failed', data);
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) this.finished = true;
    const { delta } = choice;
    if (!delta) return;
    this.content += delta.content ?? '';
    if (delta.reasoning_content) {
      this.reasoning.reasoning_content =
        (this.reasoning.reasoning_content ?? '') + delta.reasoning_content;
    }
    if (delta.reasoning) {
      this.reasoning.reasoning = (this.reasoning.reasoning ?? '') + delta.reasoning;
    }
    for (const piece of delta.reasoning_details ?? []) this.addDetail(piece);
    for (const piece of delta.tool_calls ?? []) this.addCall(piece);
    const thinking = delta.reasoning_content || delta.reasoning || '';
    if (delta.content || thinking) this.onMore({ content: this.content, thinking });
  }

  private addDetail(piece: DetailPiece): void {
    const last = this.details.at(-1);
    if (!last || piece.index == null || last.index !== piece.index || last.type !== piece.type) {
      this.details.push({ ...piece });
      return;
    }
    for (const [key, value] of Object.entries(piece)) {
      const grows = key === 'text' || key === 'summary' || key === 'data';
      if (grows && typeof value === 'string' && typeof last[key] === 'string') last[key] += value;
      else if (value != null) last[key] = value;
    }
  }

  private addCall({ index, id, function: fn, ...extra }: CallPiece): void {
    // Not every server numbers its calls, or numbers them apart; a new id is a new call.
    const entry = this.calls.findLast((c) => index == null || c.index === index);
    let call = entry?.call;
    if (!call || (id && call.id && call.id !== id)) {
      call = { function: { name: '', arguments: '' } };
      this.calls.push({ index: index ?? null, call });
    }
    Object.assign(call, extra);
    if (id) call.id = id;
    call.function.name ||= fn?.name ?? '';
    const args = fn?.arguments;
    if (typeof args === 'string' && typeof call.function.arguments === 'string') {
      call.function.arguments += args;
    } else if (args != null) {
      call.function.arguments = args;
    }
  }
}
