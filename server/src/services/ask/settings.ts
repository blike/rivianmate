import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AskSettingsDto } from '../../api-types.js';
import type { AppContext } from '../../context.js';
import type { Db } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { isLocalAddress } from './local-address.js';

const SETTINGS_KEY = 'ask_settings';

const storedSchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string(),
  model: z.string(),
  /** Encrypted, like the Rivian tokens. */
  keyEnc: z.string().nullable(),
  /** Unset in settings saved before there was a choice. */
  includePersonal: z.boolean().optional(),
});
type Stored = z.infer<typeof storedSchema>;

const EMPTY: Stored = { enabled: false, baseUrl: '', model: '', keyEnc: null };

export const askSettingsUpdate = z.object({
  /** Left out stays as it is. */
  enabled: z.boolean().optional(),
  baseUrl: z.string().trim().max(2048),
  model: z.string().trim().max(200),
  /** Left out keeps the saved key; null removes it. */
  apiKey: z.string().trim().min(1).max(4096).nullish(),
  /** Left out keeps the choice made for this server, else goes by where it is. */
  includePersonal: z.boolean().optional(),
  /** What the page showed as saved, so an old page can't undo a newer change. */
  shown: z.object({ baseUrl: z.string().max(2048), includePersonal: z.boolean() }).optional(),
});
export type AskSettingsUpdate = z.infer<typeof askSettingsUpdate>;

/** One switch at a time, so a page with old settings can't put others back. */
export const askSwitchUpdate = z.strictObject({
  enabled: z.boolean().optional(),
  includePersonal: z.boolean().optional(),
  /** The server the page showed. */
  baseUrl: z.string().max(2048),
});

export interface AskServer {
  baseUrl: string;
  apiKey: string | null;
}

/** Where questions go, ready to use. */
export interface AskEndpoint extends AskServer {
  model: string;
}

/** Places and names stay out of a model elsewhere unless the user says otherwise. */
const includesPersonal = (stored: Stored) =>
  stored.includePersonal ?? isLocalAddress(stored.baseUrl);

/** A setting that can't be used, worded for the user. */
export class AskSettingsError extends Error {}

type SettingsContext = Pick<AppContext, 'db' | 'crypto' | 'log'>;

/** The API's base address, without the path people often paste along with it. */
export function normalizeBaseUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new AskSettingsError('Enter the full address, like http://192.168.1.20:8000/v1');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AskSettingsError('The address has to start with http:// or https://');
  }
  if (url.username || url.password) {
    throw new AskSettingsError('Put the key in the API key field, not in the address');
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  return `${url.origin}${path}`;
}

async function readStored(ctx: SettingsContext): Promise<Stored> {
  const [row] = await ctx.db.select().from(appSettings).where(eq(appSettings.key, SETTINGS_KEY));
  return parseStored(ctx, row);
}

function parseStored(ctx: SettingsContext, row: { value: string } | undefined): Stored {
  if (!row) return EMPTY;
  try {
    return storedSchema.parse(JSON.parse(row.value));
  } catch (err) {
    ctx.log.warn({ err }, 'stored assistant settings are unreadable; it stays off');
    return EMPTY;
  }
}

function decryptKey(ctx: SettingsContext, stored: Stored): string | null {
  if (!stored.keyEnc) return null;
  try {
    return ctx.crypto.decrypt(stored.keyEnc);
  } catch {
    // APP_SECRET changed; the key has to be entered again.
    return null;
  }
}

const toDto = (ctx: SettingsContext, stored: Stored): AskSettingsDto => ({
  enabled: stored.enabled,
  baseUrl: stored.baseUrl,
  model: stored.model,
  hasKey: decryptKey(ctx, stored) != null,
  includePersonal: includesPersonal(stored),
});

export async function getAskSettings(ctx: SettingsContext): Promise<AskSettingsDto> {
  return toDto(ctx, await readStored(ctx));
}

/** Where questions go, or null while the assistant is off. */
export async function getAskEndpoint(
  ctx: SettingsContext,
): Promise<(AskEndpoint & { includePersonal: boolean }) | null> {
  const stored = await readStored(ctx);
  if (!stored.enabled) return null;
  return {
    baseUrl: stored.baseUrl,
    model: stored.model,
    apiKey: decryptKey(ctx, stored),
    includePersonal: includesPersonal(stored),
  };
}

const originOf = (url: string) => (url ? new URL(url).origin : null);

/**
 * The server an update describes. A saved key only ever goes back to the
 * server it was entered for: a new address needs its key entered again.
 */
export async function resolveServer(
  ctx: SettingsContext,
  update: Pick<AskSettingsUpdate, 'baseUrl' | 'apiKey'>,
): Promise<AskServer> {
  const baseUrl = normalizeBaseUrl(update.baseUrl);
  if (update.apiKey !== undefined) return { baseUrl, apiKey: update.apiKey };
  const stored = await readStored(ctx);
  const sameServer = originOf(stored.baseUrl) === originOf(baseUrl);
  return { baseUrl, apiKey: sameServer ? decryptKey(ctx, stored) : null };
}

export async function resolveEndpoint(
  ctx: SettingsContext,
  update: AskSettingsUpdate,
): Promise<AskEndpoint> {
  if (!update.model) throw new AskSettingsError('Enter the name of the model to use');
  return { ...(await resolveServer(ctx, update)), model: update.model };
}

/** Saves the form; null if the settings are no longer the ones it showed. */
export async function saveAskSettings(
  ctx: SettingsContext,
  { shown, ...update }: AskSettingsUpdate,
): Promise<AskSettingsDto | null> {
  return ctx.db.transaction(async (tx) => {
    const locked = { ...ctx, db: tx as unknown as Db };
    const isSettings = eq(appSettings.key, SETTINGS_KEY);
    const [row] = await tx.select().from(appSettings).where(isSettings).for('update');
    const before = parseStored(ctx, row);
    if (
      shown &&
      (before.baseUrl !== shown.baseUrl || includesPersonal(before) !== shown.includePersonal)
    ) {
      return null;
    }
    let stored: Stored;
    if (!update.enabled && !update.baseUrl && !update.model) {
      // Cleared: nothing to keep, the key included.
      stored = EMPTY;
    } else {
      const endpoint = await resolveEndpoint(locked, update);
      const sameServer = originOf(before.baseUrl) === originOf(endpoint.baseUrl);
      stored = {
        enabled: update.enabled ?? before.enabled,
        baseUrl: endpoint.baseUrl,
        model: endpoint.model,
        keyEnc: endpoint.apiKey ? ctx.crypto.encrypt(endpoint.apiKey) : null,
        // A choice made for one server says nothing about another.
        includePersonal:
          update.includePersonal ?? (sameServer ? before.includePersonal : undefined),
      };
    }
    const value = JSON.stringify(stored);
    await tx
      .insert(appSettings)
      .values({ key: SETTINGS_KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value } });
    return toDto(ctx, stored);
  });
}

/** Changes a switch and nothing else; null if the server is no longer the one shown. */
export async function saveAskSwitch(
  ctx: SettingsContext,
  { baseUrl, ...change }: z.infer<typeof askSwitchUpdate>,
): Promise<AskSettingsDto | null> {
  return ctx.db.transaction(async (tx) => {
    const isSettings = eq(appSettings.key, SETTINGS_KEY);
    const [row] = await tx.select().from(appSettings).where(isSettings).for('update');
    const before = parseStored(ctx, row);
    if (!row || before.baseUrl !== baseUrl) return null;
    const stored = { ...before, ...change };
    await tx
      .update(appSettings)
      .set({ value: JSON.stringify(stored) })
      .where(isSettings);
    return toDto(ctx, stored);
  });
}
