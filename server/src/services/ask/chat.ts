import { z } from 'zod';
import type { AskAnswerDto, AskMessage, AskSourceDto } from '../../api-types.js';
import type { Logger } from '../../logger.js';
import type { AskEndpoint, AskServer } from './settings.js';
import { AskToolError, localCalendar } from './summaries.js';
import { type ToolContext, dataCoverage, runTool, toolDefinitions, toolLabel } from './tools.js';

/** A local model may have to load first, which can take a minute or two. */
const REPLY_TIMEOUT_MS = 180_000;
const LIST_TIMEOUT_MS = 15_000;
/** OpenRouter's list of models is about 1 MB. */
const MAX_REPLY_BYTES = 8 * 1024 * 1024;
/** Lookups for one question, so a confused model can't keep the database busy. */
const MAX_LOOKUPS = 24;
/** Times the model may look something up before it has to answer. */
const MAX_ROUNDS = 8;
const MAX_CALLS_PER_ROUND = 8;

/** The model or its server couldn't answer; worded for the user. */
export class AskError extends Error {}

// Loose, as some services attach fields of their own that they need back.
const toolCallSchema = z.looseObject({
  id: z.string().nullish(),
  function: z.object({
    name: z.string(),
    // A string by the API's definition, though some servers send the object.
    arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).nullish(),
  }),
});

const replySchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(toolCallSchema).nullish(),
          // A reasoning model's thinking, under the names services give it.
          reasoning_content: z.unknown().optional(),
          reasoning: z.unknown().optional(),
          reasoning_details: z.unknown().optional(),
        }),
      }),
    )
    .min(1),
});

type Reply = z.infer<typeof replySchema>['choices'][number]['message'];

/**
 * Thinking goes back with the calls it led to: some services refuse the next
 * request without it. It's never shown or kept.
 */
function thinkingOf(reply: Reply): Record<string, unknown> {
  const { reasoning_content, reasoning, reasoning_details } = reply;
  return Object.fromEntries(
    Object.entries({ reasoning_content, reasoning, reasoning_details }).filter(
      ([, value]) => value != null,
    ),
  );
}

type WireMessage =
  | { role: 'system' | 'user' | 'assistant'; content: string }
  | {
      role: 'assistant';
      content: string;
      tool_calls: {
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
      }[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

/** What the server said went wrong, short enough to show. */
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string };
    const message = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message;
    if (typeof message === 'string' && message) return `: ${message.slice(0, 200)}`;
  } catch {
    // Not JSON; the status says enough.
  }
  return '';
}

/** The reply as text, refusing one too large to hold however small it was sent. */
async function readBody(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  // Leaving the loop early also cancels the rest of the download.
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > MAX_REPLY_BYTES) throw new AskError("The model server's reply was too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Sends a request to the model's server; what goes wrong is worded for the user. */
async function request(
  server: AskServer,
  path: string,
  options: { body?: unknown; headers?: Record<string, string>; timeoutMs: number },
  signal: AbortSignal,
): Promise<string> {
  let status: number;
  let body: string;
  try {
    const response = await fetch(`${server.baseUrl}${path}`, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers: {
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {}),
        ...options.headers,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      // The key and the question go to the address that was entered, nowhere else.
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs)]),
    });
    status = response.status;
    body = await readBody(response);
  } catch (err) {
    if (signal.aborted || err instanceof AskError) throw err;
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new AskError('The model took too long to answer');
    }
    throw new AskError("Couldn't reach the model's server. Check its address in Settings");
  }
  if (status === 401 || status === 403) {
    throw new AskError(
      server.apiKey
        ? "The model's server refused the API key"
        : "The model's server needs an API key",
    );
  }
  if (status < 200 || status >= 300) {
    throw new AskError(`The model's server answered with error ${status}${errorDetail(body)}`);
  }
  return body;
}

async function complete(
  endpoint: AskEndpoint,
  messages: readonly WireMessage[],
  tools: readonly unknown[],
  signal: AbortSignal,
) {
  const body = await request(
    endpoint,
    '/chat/completions',
    { body: { model: endpoint.model, messages, tools }, timeoutMs: REPLY_TIMEOUT_MS },
    signal,
  );
  try {
    return replySchema.parse(JSON.parse(body)).choices[0]!.message;
  } catch {
    throw new AskError("The server's reply wasn't in the format of an OpenAI-compatible API");
  }
}

/**
 * Some servers leave a reasoning model's thinking in the answer, at times
 * without its opening tag.
 */
const withoutThinking = (text: string) => text.replace(/^[\s\S]*<\/think>/, '').trim();

export function systemPrompt(
  today: string,
  coverage: readonly string[],
  personal: boolean,
): string {
  return [
    "You answer questions about the user's electric vehicle, using the functions to look up its data.",
    'Take every number from a function result. Never guess, estimate or do long sums yourself: ask for the range or grouping that gives the figure.',
    "Don't explain why a number is what it is unless results show it. For efficiency you can compare outside temperature, net climb and drive mode; say it goes along with them, not that they caused it. Otherwise say the data doesn't show why.",
    personal
      ? "If the functions can't answer, say so plainly. Results name places, addresses and drivers: use them when they help. You can't see coordinates or the route between places, and you can't change anything or control the vehicle."
      : "If the functions can't answer, say so plainly. You can't see places, addresses, routes or who drove, as the user keeps those out (Settings can include them), and you can't change anything or control the vehicle.",
    'Say when a figure is an estimate, or leaves some drives or charges out.',
    'Answer in the language of the question, briefly, in plain text without Markdown or tables. Use the units in the results.',
    `Today is ${today}. Data available:`,
    ...coverage.map((line) => `- ${line}`),
    'For "ever" or "in total", use that kind of data\'s whole range.',
  ].join('\n');
}

function parseArguments(raw: z.infer<typeof toolCallSchema>['function']['arguments']): unknown {
  if (raw == null || raw === '') return {};
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    throw new AskToolError('The arguments were not valid JSON');
  }
}

/** Calls as they go back to the model: with an id, and arguments its server can parse. */
function wireCalls(calls: readonly z.infer<typeof toolCallSchema>[], idPrefix: string) {
  return calls.map((call, i) => {
    let args = '{}';
    try {
      args = JSON.stringify(parseArguments(call.function.arguments));
    } catch {
      // Not JSON; the error in the result says so.
    }
    return {
      ...call,
      id: call.id || `${idPrefix}_${i}`,
      type: 'function' as const,
      function: { name: call.function.name, arguments: args },
    };
  });
}

/** Answers the last question, looking up what the model asks for on the way. */
export async function ask(
  ctx: ToolContext,
  endpoint: AskEndpoint,
  conversation: readonly AskMessage[],
  options: { signal: AbortSignal; log: Logger },
): Promise<AskAnswerDto> {
  const today = localCalendar(ctx.timeZone).day(ctx.now);
  const messages: WireMessage[] = [
    { role: 'system', content: systemPrompt(today, await dataCoverage(ctx), ctx.personal) },
    ...conversation.map(({ role, content }) => ({ role, content })),
  ];
  const tools = toolDefinitions(ctx.personal);
  const sources: AskSourceDto[] = [];
  let nudged = false;
  let looked = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const reply = await complete(endpoint, messages, tools, options.signal);
    const calls = (reply.tool_calls ?? []).slice(0, MAX_CALLS_PER_ROUND);
    const text = withoutThinking(reply.content ?? '');
    if (calls.length === 0) {
      if (text) return { answer: text, sources };
      if (nudged) throw new AskError('The model gave an empty answer. Try asking again');
      nudged = true;
      messages.push({ role: 'user', content: 'Now answer the question.' });
      continue;
    }
    looked += calls.length;
    if (looked > MAX_LOOKUPS) break;
    const wired = wireCalls(calls, `call_${round}`);
    messages.push({ role: 'assistant', content: text, ...thinkingOf(reply), tool_calls: wired });
    for (const [i, call] of calls.entries()) {
      options.signal.throwIfAborted();
      const name = call.function.name;
      let result: unknown;
      try {
        const args = parseArguments(call.function.arguments);
        result = await runTool(ctx, name, args);
        sources.push({ label: toolLabel(name), result: result as AskSourceDto['result'] });
      } catch (err) {
        // The model gets another go at a call it got wrong.
        if (err instanceof AskToolError) result = { error: err.message };
        else {
          options.log.error({ err, lookup: toolLabel(name) }, 'assistant lookup failed');
          result = { error: 'This lookup failed. Tell the user it is unavailable.' };
        }
      }
      messages.push({
        role: 'tool',
        tool_call_id: wired[i]!.id,
        content: JSON.stringify(result),
      });
    }
  }
  throw new AskError('That took too many lookups. Try a narrower question');
}

const modelListSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      /** OpenRouter: what the model takes. */
      supported_parameters: z.array(z.string()).nullish(),
      /** Lemonade: what the model does. */
      labels: z.array(z.string()).nullish(),
    }),
  ),
});

/** Models that don't chat, by name, where the server doesn't say what they do. */
const NOT_CHAT =
  /embed|whisper|tts|transcribe|dall-e|image|moderation|realtime|audio|sora|rerank|veo|imagen/i;

function canAnswer(model: z.infer<typeof modelListSchema>['data'][number]): boolean {
  if (model.supported_parameters) return model.supported_parameters.includes('tools');
  if (model.labels?.length) return model.labels.includes('tool-calling');
  return !NOT_CHAT.test(model.id);
}

/**
 * The models a server offers, without those known not to call functions.
 * Sends nothing but the key.
 */
export async function listModels(server: AskServer, signal: AbortSignal): Promise<string[]> {
  // Anthropic lists 20 at a time unless asked for more; others don't page.
  const anthropic = new URL(server.baseUrl).hostname === 'api.anthropic.com';
  const body = await request(
    server,
    anthropic ? '/models?limit=1000' : '/models',
    {
      headers: anthropic ? { 'anthropic-version': '2023-06-01' } : {},
      timeoutMs: LIST_TIMEOUT_MS,
    },
    signal,
  );
  let models: z.infer<typeof modelListSchema>['data'];
  try {
    models = modelListSchema.parse(JSON.parse(body)).data;
  } catch {
    throw new AskError("This server doesn't list its models. Type the model's name instead");
  }
  // Google may name them "models/…", though its API takes the bare name.
  const ids = models.filter(canAnswer).map((m) => m.id.replace(/^models\//, ''));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

/**
 * Whether the model answers and can call functions, which it needs to. Sends
 * nothing about the vehicle.
 */
export async function testEndpoint(endpoint: AskEndpoint, signal: AbortSignal): Promise<void> {
  const messages: WireMessage[] = [
    { role: 'user', content: 'Call the function "connection_check" now, then say it worked.' },
  ];
  const tools = [
    {
      type: 'function',
      function: {
        name: 'connection_check',
        description: 'Confirms that functions can be called.',
        parameters: { type: 'object', properties: {} },
      },
    },
  ];
  const reply = await complete(endpoint, messages, tools, signal);
  const calls = reply.tool_calls ?? [];
  if (!calls.some((call) => call.function.name === 'connection_check')) {
    throw new AskError(
      "The model answered but didn't call a function, which it has to do to look up your data. Try another model, or turn on tool calling on its server",
    );
  }
  // Then its result, as a real question would: some servers only fail here.
  const wired = wireCalls(calls, 'check');
  messages.push(
    { role: 'assistant', content: reply.content ?? '', ...thinkingOf(reply), tool_calls: wired },
    ...wired.map(({ id }) => ({ role: 'tool' as const, tool_call_id: id, content: '{"ok":true}' })),
  );
  await complete(endpoint, messages, tools, signal);
}
