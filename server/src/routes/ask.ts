import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type {
  AskAnswerDto,
  AskModelsResult,
  AskSettingsDto,
  AskStreamEvent,
  AskTestResult,
} from '../api-types.js';
import type { AppContext } from '../context.js';
import { AskError, ask, listModels, testEndpoint } from '../services/ask/chat.js';
import {
  AskSettingsError,
  askSettingsUpdate,
  askSwitchUpdate,
  getAskEndpoint,
  getAskSettings,
  resolveEndpoint,
  resolveServer,
  saveAskSettings,
  saveAskSwitch,
} from '../services/ask/settings.js';
import { isTimeZone } from '../services/imports/time-zone.js';
import { isTeslaMateVehicle } from '../teslamate/ids.js';
import { getUnitPreferences } from './settings.js';

/** Enough to follow a conversation without it growing past a local model's context. */
const MAX_MESSAGES = 20;
/** A model at home answers one at a time anyway, and lookups share the database. */
const MAX_AT_ONCE = 3;
const SETTINGS_CHANGED = 'The settings for this page have changed. Check them, then try again';

const questionSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(8000),
      }),
    )
    .min(1)
    .max(MAX_MESSAGES)
    .refine((messages) => messages.at(-1)?.role === 'user', 'the last message must be a question'),
  tz: z.string().max(64).refine(isTimeZone, 'not a time zone'),
  /** The settings the page showed: a conversation is only for the server it was held with. */
  baseUrl: z.string().max(2048),
  includePersonal: z.boolean(),
});

/** Aborts once the browser gives up on the request, so the model stops too. */
function abortWithRequest(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  // Gone already: there's no close left to hear.
  if (reply.raw.destroyed) controller.abort();
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller.signal;
}

const STREAM_TYPE = 'application/x-ndjson';

/**
 * Tells of the work on an answer as it happens. Nothing goes out before there's something
 * to say, so a question that fails at once still gets a plain error.
 */
function answerStream(reply: FastifyReply) {
  let started = false;
  return {
    get started() {
      return started;
    },
    send(event: AskStreamEvent) {
      if (reply.raw.destroyed) return;
      if (!started) {
        started = true;
        reply.hijack();
        reply.raw.writeHead(200, {
          'Content-Type': STREAM_TYPE,
          'Cache-Control': 'no-cache',
          // Asks a proxy in front not to hold it back.
          'X-Accel-Buffering': 'no',
        });
      }
      reply.raw.write(`${JSON.stringify(event)}\n`);
    },
    end: () => reply.raw.end(),
  };
}

/** Questions about the vehicle's data, answered by the model the user chose. */
export async function askRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  let answering = 0;

  app.get('/api/settings/ask', async (): Promise<AskSettingsDto> => getAskSettings(ctx));

  app.put('/api/settings/ask', async (request, reply) => {
    try {
      const saved = await saveAskSettings(ctx, askSettingsUpdate.parse(request.body));
      return saved ?? reply.code(409).send({ error: SETTINGS_CHANGED });
    } catch (err) {
      if (err instanceof AskSettingsError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  app.patch('/api/settings/ask', async (request, reply) => {
    const saved = await saveAskSwitch(ctx, askSwitchUpdate.parse(request.body));
    return saved ?? reply.code(409).send({ error: SETTINGS_CHANGED });
  });

  /** Tries the settings as entered, before they're saved. */
  app.post('/api/settings/ask/test', async (request, reply): Promise<AskTestResult> => {
    const update = askSettingsUpdate.parse(request.body);
    try {
      await testEndpoint(await resolveEndpoint(ctx, update), abortWithRequest(reply));
      return { ok: true, error: null };
    } catch (err) {
      if (err instanceof AskSettingsError || err instanceof AskError) {
        return { ok: false, error: err.message };
      }
      throw err;
    }
  });

  /** What the server as entered offers, to choose a model from. */
  app.post('/api/settings/ask/models', async (request, reply): Promise<AskModelsResult> => {
    const server = askSettingsUpdate.pick({ baseUrl: true, apiKey: true }).parse(request.body);
    try {
      const resolved = await resolveServer(ctx, server);
      return { models: await listModels(resolved, abortWithRequest(reply)), error: null };
    } catch (err) {
      if (err instanceof AskSettingsError || err instanceof AskError) {
        return { models: [], error: err.message };
      }
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>('/api/vehicles/:id/ask', async (request, reply) => {
    const { messages, tz, baseUrl, includePersonal } = questionSchema.parse(request.body);
    if (isTeslaMateVehicle(request.params.id)) {
      return reply.code(400).send({ error: "Questions about TeslaMate vehicles aren't supported" });
    }
    const endpoint = await getAskEndpoint(ctx);
    if (!endpoint) return reply.code(409).send({ error: 'Turn this on in Settings first' });
    // Changed in another tab since: what was said here may hold places and
    // names, or be meant for another server.
    if (endpoint.baseUrl !== baseUrl || endpoint.includePersonal !== includePersonal) {
      return reply.code(409).send({ error: SETTINGS_CHANGED });
    }
    if (answering >= MAX_AT_ONCE) {
      return reply.code(429).send({ error: 'Other questions are still being answered' });
    }
    answering++;
    const signal = abortWithRequest(reply);
    const stream = request.headers.accept?.includes(STREAM_TYPE) ? answerStream(reply) : null;
    try {
      const answer: AskAnswerDto = await ask(
        {
          db: ctx.db,
          vehicleId: request.params.id,
          units: await getUnitPreferences(ctx),
          timeZone: tz,
          now: new Date(),
          personal: endpoint.includePersonal,
        },
        endpoint,
        messages,
        { signal, log: ctx.log, onEvent: stream?.send },
      );
      if (!stream) return answer;
      stream.send({ type: 'done', answer });
      stream.end();
      return reply;
    } catch (err) {
      if (stream?.started) {
        // Too late for a status; the stream says what went wrong instead.
        if (!signal.aborted) {
          if (!(err instanceof AskError)) ctx.log.error({ err }, 'answering a question failed');
          const error = err instanceof AskError ? err.message : 'Something went wrong';
          stream.send({ type: 'error', error });
        }
        stream.end();
        return reply;
      }
      if (err instanceof AskError) return reply.code(502).send({ error: err.message });
      // Nobody is waiting for the answer any more.
      if (signal.aborted) return reply.code(499).send();
      throw err;
    } finally {
      answering--;
    }
  });
}
