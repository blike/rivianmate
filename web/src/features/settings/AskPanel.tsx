import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isLocalAddress } from '@server/services/ask/local-address';
import type { AskSettingsDto, AskSettingsUpdate } from '../../api/client';
import {
  useAskModels,
  useAskSettings,
  useSetAskSettings,
  useSetAskSwitch,
  useTestAsk,
} from '../../api/hooks';
import { TextField } from '../../components/AuthCard';
import { Select } from '../../components/Select';
import { ASK_NAME } from '../ask/name';
import { ASK_SERVICES, type AskServiceId, serviceOf } from './askServices';
import { SettingRow, SettingsGroup, Switch } from './SettingsControls';

/** The model that answers questions, and what it gets to see. */
export function AskPanel() {
  const { data: settings, isError } = useAskSettings();
  // A failed refresh keeps what's there, and what's being typed.
  if (isError && !settings) {
    return (
      <p role="alert" className="text-sm text-(--status-critical)">
        Couldn’t load these settings.
      </p>
    );
  }
  if (!settings) return null;
  return (
    <>
      <AskForm settings={settings} />
      <SettingsGroup title="What is sent">
        <SettingRow
          label="Sent to the model’s server"
          description="Your question and the conversation so far, today’s date, and which dates you have data for. Then the figures looked up to answer: dates, part of the day, distances, durations, drive modes, energy, efficiency, costs, outside temperature, height climbed and descended, battery, range and tire readings, charge limit, odometer, software version, when the vehicle last reported, and whether charging was at home. “Data used” under each answer shows those figures. Anything you type is sent as you typed it."
        />
        <SettingRow
          label="Sent only with “Include places and names” on"
          description="Where drives started and ended and where you charged, with addresses and towns, start times, saved places, driver names, and your vehicle’s name."
        />
        <SettingRow
          label="Never sent"
          description="Coordinates, the routes you took, your VIN, and your Rivian account, unless you type them yourself."
        />
        <SettingRow
          label="Read-only"
          description="The model can only ask for a fixed set of figures. It can’t change your data or control the vehicle."
        />
      </SettingsGroup>
    </>
  );
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function AskForm(props: { settings: AskSettingsDto }) {
  const { settings } = props;
  const save = useSetAskSettings();
  const flip = useSetAskSwitch();
  const test = useTestAsk();
  /** A switch's new position, until it's saved. */
  const [enabledChoice, setEnabledChoice] = useState<boolean | null>(null);
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [key, setKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  // Made for one server, so another address goes back to that address's default.
  const [choice, setChoice] = useState<{ origin: string | null; personal: boolean } | null>(null);
  const [service, setService] = useState<AskServiceId>(() => serviceOf(settings.baseUrl));
  const models = useAskModels();
  const chosen = ASK_SERVICES[service];

  const server = {
    baseUrl: baseUrl.trim(),
    ...(key.trim() ? { apiKey: key.trim() } : removeKey ? { apiKey: null } : {}),
  };
  const origin = originOf(server.baseUrl);
  const savedOrigin = originOf(settings.baseUrl);
  const enabled = enabledChoice ?? settings.enabled;
  const includePersonal =
    choice?.origin === origin
      ? choice.personal
      : origin === savedOrigin
        ? settings.includePersonal
        : isLocalAddress(server.baseUrl);
  const isSetUp = settings.baseUrl !== '' && settings.model !== '';
  // Only what was chosen here: the rest may have changed on another device.
  const update = {
    ...(enabledChoice != null ? { enabled: enabledChoice } : {}),
    ...(choice?.origin === origin ? { includePersonal: choice.personal } : {}),
    model: model.trim(),
    ...server,
    shown: { baseUrl: settings.baseUrl, includePersonal: settings.includePersonal },
  } satisfies AskSettingsUpdate;
  const busy = save.isPending || flip.isPending || test.isPending;
  const complete = update.baseUrl !== '' && update.model !== '';
  /** A result is about what was in the form then, not after an edit. */
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      // Resetting one still running would hide how it ends.
      if (!save.isPending) save.reset();
      if (!flip.isPending) flip.reset();
      test.reset();
    };
  /** As `edit`, for what decides which models there are. */
  const editServer =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      edit(set)(value);
      models.reset();
    };
  /**
   * Once there's a model, the switches save by themselves, as elsewhere in
   * Settings: only themselves, not what else is being edited in the form.
   */
  const saveSwitch = (change: { enabled: boolean } | { includePersonal: boolean }) =>
    flip.mutate(
      { ...change, baseUrl: settings.baseUrl },
      {
        // Saved or not, it then shows what's stored.
        onSettled: () => ('enabled' in change ? setEnabledChoice(null) : setChoice(null)),
      },
    );
  const switchEnabled = (on: boolean) => {
    if (busy) return;
    edit(setEnabledChoice)(on);
    if (isSetUp) saveSwitch({ enabled: on });
  };
  const switchPersonal = (personal: boolean) => {
    if (busy) return;
    edit(setChoice)({ origin, personal });
    if (isSetUp && origin === savedOrigin) saveSwitch({ includePersonal: personal });
  };
  const unsaved =
    !save.isPending &&
    !flip.isPending &&
    (update.baseUrl !== settings.baseUrl ||
      update.model !== settings.model ||
      'apiKey' in update ||
      enabled !== settings.enabled ||
      includePersonal !== settings.includePersonal);
  const offered = models.data?.models ?? [];
  const modelsError =
    models.error?.message ??
    models.data?.error ??
    (models.data && offered.length === 0 ? 'No models that can look things up were found.' : null);
  const result = save.isError
    ? { ok: false, text: save.error.message }
    : flip.isError
      ? { ok: false, text: flip.error.message }
      : test.isError
        ? { ok: false, text: test.error.message }
        : test.data
          ? { ok: test.data.ok, text: test.data.error ?? 'It works: the model can look things up.' }
          : save.isSuccess || flip.isSuccess
            ? { ok: true, text: 'Saved.' }
            : null;

  return (
    <SettingsGroup
      title="Model"
      note="Works with any OpenAI-compatible API. The model has to support tool calling."
    >
      <SettingRow
        label={`Show ${ASK_NAME}`}
        description="Adds the page to the menu. For vehicles from your Rivian account, not TeslaMate’s."
      >
        <Switch label={`Show ${ASK_NAME}`} checked={enabled} onChange={switchEnabled} />
      </SettingRow>
      <SettingRow
        label="Include places and names"
        description="Lets answers use where you drove and charged, addresses, driver names and your vehicle’s name. On by default for a model on your own network, off for any other. Turn it off if your server passes questions on to a cloud service."
      >
        <Switch
          label="Include places and names"
          checked={includePersonal}
          onChange={switchPersonal}
        />
      </SettingRow>
      <form
        noValidate
        className="max-w-lg space-y-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(update, {
            onSuccess: (saved) => {
              setBaseUrl(saved.baseUrl);
              setKey('');
              setRemoveKey(false);
              setEnabledChoice(null);
              setChoice(null);
              test.reset();
            },
          });
        }}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="ask-service" className="text-sm font-medium text-(--text-secondary)">
              Service
            </label>
            <Select
              id="ask-service"
              label="Service"
              value={service}
              options={(Object.keys(ASK_SERVICES) as AskServiceId[]).map((id) => ({
                value: id,
                label: ASK_SERVICES[id].label,
              }))}
              onChange={(id) => {
                setService(id);
                // A different server has different models, and its own key.
                editServer(setBaseUrl)(ASK_SERVICES[id].baseUrl);
                setModel('');
                setKey('');
              }}
            />
          </div>
          <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-(--text-muted)">
            {chosen.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {chosen.keyUrl && (
            <a
              href={chosen.keyUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-xs text-(--accent) hover:underline"
            >
              Create a key at {new URL(chosen.keyUrl).host}
            </a>
          )}
        </div>
        <TextField
          label="API address"
          value={baseUrl}
          onChange={editServer(setBaseUrl)}
          placeholder={chosen.placeholder}
          autoComplete="off"
          hint={
            /^http:/i.test(server.baseUrl) &&
            origin != null &&
            !isLocalAddress(server.baseUrl) &&
            'This address isn’t encrypted: others could read your key and questions on the way. Use https:// if you can.'
          }
        />
        <TextField
          label="API key"
          type="password"
          value={key}
          onChange={editServer(setKey)}
          placeholder={
            settings.hasKey && !removeKey
              ? 'Saved'
              : chosen.keyUrl
                ? 'Paste your key'
                : 'Not needed for most local models'
          }
          autoComplete="new-password"
          hint={
            settings.hasKey &&
            (removeKey
              ? 'The saved key is removed when you save.'
              : 'Leave empty to keep the saved key. A new address needs its key entered again.')
          }
        />
        <TextField
          label="Model"
          value={model}
          onChange={edit(setModel)}
          placeholder="The model’s name on that server"
          autoComplete="off"
        />
        <div className="flex flex-wrap items-center gap-3">
          {offered.length > 0 ? (
            <>
              <label htmlFor="ask-offered" className="text-sm text-(--text-secondary)">
                On this server
              </label>
              <Select
                id="ask-offered"
                label="Models on this server"
                align="left"
                value={model}
                options={[
                  ...(offered.includes(model)
                    ? []
                    : [{ value: model, label: model || 'Choose a model' }]),
                  ...offered,
                ]}
                onChange={edit(setModel)}
              />
            </>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              disabled={models.isPending || server.baseUrl === ''}
              onClick={() => models.mutate(server)}
            >
              {models.isPending ? 'Looking…' : 'Show available models'}
            </button>
          )}
          {modelsError && (
            <p role="alert" className="text-xs text-(--status-critical)">
              {modelsError}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" className="btn-primary" disabled={busy || (enabled && !complete)}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy || !complete}
            onClick={() => {
              save.reset();
              flip.reset();
              test.mutate(update);
            }}
          >
            {test.isPending ? 'Testing…' : 'Test'}
          </button>
          {settings.hasKey && !removeKey && (
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => editServer(setRemoveKey)(true)}
            >
              Remove key
            </button>
          )}
          {unsaved && <span className="text-sm text-(--text-muted)">Not saved yet.</span>}
        </div>
        {settings.enabled && (
          <Link to="/ask" className="inline-block text-sm text-(--accent) hover:underline">
            Open {ASK_NAME}
          </Link>
        )}
        {result && (
          <p
            role={result.ok ? 'status' : 'alert'}
            className={`text-sm ${result.ok ? 'text-(--status-good)' : 'text-(--status-critical)'}`}
          >
            {result.text}
          </p>
        )}
      </form>
    </SettingsGroup>
  );
}
