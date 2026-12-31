import { describe, expect, it } from 'vitest';
import { ReplyStream, type ReplySoFar } from './reply-stream.js';

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;

/** Fed a few characters at a time, as a network might. */
function read(body: string, size = 7) {
  const seen: ReplySoFar[] = [];
  const stream = new ReplyStream((soFar) => seen.push(soFar));
  for (let i = 0; i < body.length; i += size) stream.push(body.slice(i, i + size));
  return { reply: stream.end(), seen };
}

describe('ReplyStream', () => {
  it('puts text and thinking back together, telling as it goes', () => {
    const { reply, seen } = read(
      `: keep-alive\r\n\r\n${chunk({ reasoning: 'Let me ' })}${chunk({ reasoning: 'look' })}` +
        `${chunk({ content: 'Ten ' })}${chunk({ content: 'miles' }, 'stop')}` +
        'data: {"choices":[],"usage":{}}\n\ndata: [DONE]\n\n',
    );
    expect(reply).toMatchObject({ content: 'Ten miles', reasoning: 'Let me look' });
    expect(seen).toEqual([
      { content: '', thinking: 'Let me ' },
      { content: '', thinking: 'look' },
      { content: 'Ten ', thinking: '' },
      { content: 'Ten miles', thinking: '' },
    ]);
  });

  it('joins the pieces of each call, and keeps extra fields', () => {
    const piece = (index: number, args: string, more: object = {}) => ({
      index,
      function: { arguments: args },
      ...more,
    });
    const { reply } = read(
      chunk({
        tool_calls: [{ index: 0, id: 'a', function: { name: 'one', arguments: '{"x"' } }],
      }) +
        chunk({ tool_calls: [piece(0, ':1}', { extra_content: { signature: 's' } })] }) +
        chunk({ tool_calls: [{ index: 1, id: 'b', function: { name: 'two' } }] }) +
        chunk({ tool_calls: [piece(1, '{}')] }, 'tool_calls'),
    );
    expect(reply.tool_calls).toEqual([
      {
        id: 'a',
        function: { name: 'one', arguments: '{"x":1}' },
        extra_content: { signature: 's' },
      },
      { id: 'b', function: { name: 'two', arguments: '{}' } },
    ]);
  });

  it.each([[0], [undefined]])('tells calls apart by id when all are numbered %s', (index) => {
    const whole = (id: string) => ({ index, id, function: { name: id, arguments: '{}' } });
    const { reply } = read(chunk({ tool_calls: [whole('a'), whole('b')] }, 'tool_calls'));
    expect(reply.tool_calls.map((c) => c.function)).toEqual([
      { name: 'a', arguments: '{}' },
      { name: 'b', arguments: '{}' },
    ]);
  });

  it('joins reasoning details that belong together', () => {
    const detail = (more: object) => ({
      reasoning_details: [{ type: 'reasoning.text', index: 0, ...more }],
    });
    const { reply } = read(
      chunk(detail({ text: 'a' })) +
        chunk(detail({ text: 'b' })) +
        chunk(detail({ signature: 's' }), 'stop'),
    );
    expect(reply.reasoning_details).toEqual([
      { type: 'reasoning.text', index: 0, text: 'ab', signature: 's' },
    ]);
  });

  it('refuses a stream that broke off, failed, or is something else', () => {
    expect(() => read(chunk({ content: 'Ten' }))).toThrow('ended early');
    expect(() => read('data: {"error":{"message":"overloaded"}}\n\n')).toThrow('failed');
    expect(() => read('data: nope\n\n')).toThrow('not a chat completion');
  });
});
