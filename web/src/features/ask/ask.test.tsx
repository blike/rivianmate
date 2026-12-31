// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render as mount,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { ApiError, type AskSettingsDto, api } from '../../api/client';
import { AskPanel } from '../settings/AskPanel';
import { AnswerActions } from './AnswerActions';
import { AskPage } from './AskPage';
import { WAITING_LINES, waitingLine } from './Waiting';
import { ASK_EXAMPLES } from './examples';
import { type AskTurn, type Conversation, messagesFor, useAskConversation } from './conversation';
import { followUpsFor } from './followUps';
import { sourceView } from './sources';

const ON: AskSettingsDto = {
  enabled: true,
  baseUrl: 'http://nas:8000/v1',
  model: 'test-model',
  hasKey: true,
  includePersonal: true,
};
const turn = (n: number, answer = `A${n}`): AskTurn => ({
  question: `Q${n}`,
  answer,
  sources: [],
});

const render = (settings: AskSettingsDto, node: React.ReactNode) => {
  const client = new QueryClient();
  client.setQueryData(['askSettings'], settings);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
};
const page = (settings: AskSettingsDto, over: Partial<Conversation> = {}) =>
  render(
    settings,
    <AskPage
      conversation={{
        turns: [],
        asking: null,
        askedAt: 0,
        failed: null,
        send: () => {},
        stop: () => {},
        clear: () => {},
        ...over,
      }}
    />,
  );

describe('messagesFor', () => {
  it('sends past answers before the new question, within the server’s limit', () => {
    expect(messagesFor([turn(1)], 'Q2').map((m) => m.content)).toEqual(['Q1', 'A1', 'Q2']);
    const long = messagesFor(
      Array.from({ length: 30 }, (_, i) => turn(i)),
      'last',
    );
    expect(long.length).toBeLessThanOrEqual(20);
    expect(long[0]!.role).toBe('user');
    expect(long.at(-1)).toEqual({ role: 'user', content: 'last' });
  });
});

describe('sourceView', () => {
  it('lays out everything the model was given', () => {
    const view = sourceView({
      label: 'Drive totals',
      result: {
        from: '2026-11-01',
        to: '2026-11-30',
        units: { distance: 'mi', currency: null },
        note: 'Estimated.',
        matching: 3,
        by_use: { gear_guard: 1.5 },
        groups: [
          { group: '2026-11', distance: 1234.5 },
          { group: 'x', efficiency: null },
        ],
      },
    });
    expect(view).toEqual({
      title: 'Drive totals, 2026-11-01 to 2026-11-30',
      note: 'Estimated.',
      units: 'Distance: mi',
      figures: [
        ['Matching', '3'],
        ['By use: gear guard', '1.5'],
      ],
      tables: [
        {
          title: 'Groups',
          columns: ['Group', 'Distance', 'Efficiency'],
          rows: [
            ['2026-11', '1,234.5', '–'],
            ['x', '–', '–'],
          ],
        },
      ],
    });
  });
});

describe('AskPage', () => {
  it('points to Settings while it is off', () => {
    const html = page({ ...ON, enabled: false });
    expect(html).toContain('/settings?section=ask');
    expect(html).not.toContain('<textarea');
    expect(html).toContain(ASK_EXAMPLES[0]!.questions[0]);
    expect(html).not.toContain('<button');
  });

  it('offers examples until something is asked, the same ones as the docs', () => {
    const docs = readFileSync(
      resolve(import.meta.dirname, '../../../../website/docs/configuration/ai-assistant.md'),
      'utf8',
    );
    const [html, asked] = [page(ON), page(ON, { turns: [turn(1)] })];
    for (const question of ASK_EXAMPLES.flatMap((e) => e.questions)) {
      expect(html).toContain(question);
      expect(asked).not.toContain(question);
      expect(docs).toContain(question);
    }
  });

  it('offers places only when they are included', () => {
    const html = page(ON);
    expect(html).toContain('Places and people');
    expect(html).toContain('Places and names on');
    const without = page({ ...ON, includePersonal: false });
    expect(without).not.toContain('Places and people');
    expect(without).toContain('Places and names off');
  });

  it('keeps the page when only a refresh of the settings failed', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['askSettings'], ON);
    vi.spyOn(api, 'askSettings').mockRejectedValue(new Error('offline'));
    mount(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AskPanel />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'typed' } });
    await waitFor(() => expect(client.getQueryState(['askSettings'])!.status).toBe('error'));
    expect(screen.getByLabelText<HTMLInputElement>('Model').value).toBe('typed');
    cleanup();
    vi.restoreAllMocks();
  });

  it('counts the seconds, and says it once to a screen reader', () => {
    const html = page(ON, { asking: 'Q', askedAt: Date.now() - 12_300 });
    expect(html).toContain('12 s');
    expect(html).toMatch(/role="status"[^>]*>Looking that up/);
  });

  it('goes through every waiting line before repeating one', () => {
    const lines = WAITING_LINES.map((_, i) => waitingLine(1_000_000, 1_000_000 + i * 3500));
    expect(new Set(lines).size).toBe(WAITING_LINES.length);
    expect(new Set(WAITING_LINES).size).toBe(WAITING_LINES.length);
  });

  it('offers follow-ups to the last answer only, and none while busy', () => {
    const looked = { ...turn(1), sources: [{ label: 'Drive totals', result: {} }] };
    expect(page(ON, { turns: [looked] })).toContain('Break that down by month');
    expect(page(ON, { turns: [looked, turn(2)] })).not.toContain('Break that down');
    expect(page(ON, { turns: [looked], asking: 'Q' })).not.toContain('Break that down');
    expect(followUpsFor(looked.sources, ['Break that down by month'])).not.toContain(
      'Break that down by month',
    );
  });

  it('turns the send button into a stop button while answering', () => {
    expect(page(ON)).toContain('aria-label="Send"');
    const html = page(ON, { asking: 'Q' });
    expect(html).toContain('aria-label="Stop"');
    expect(html).not.toContain('aria-label="Send"');
  });

  it('opens the figures behind an answer, and closes them again', () => {
    // jsdom has dialogs, but can't open them.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    vi.stubGlobal('scrollTo', () => {});
    const sources = [{ label: 'Drive totals', result: { matching: 1234 } }];
    mount(<AnswerActions answer="A" sources={sources} />);
    expect(screen.queryByText('1,234')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Data used' }));
    expect(screen.getByRole('dialog', { name: 'Data used' })).toBeTruthy();
    expect(screen.getByText('1,234')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('1,234')).toBeNull();
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says where questions go', () => {
    const html = page(ON);
    expect(html).toContain('/settings?section=ask');
    expect(html).toContain('nas:8000');
    expect(html).toContain('test-model');
  });

  it('shows an answer as text, never as markup', () => {
    const html = page(ON, { turns: [turn(1, '<img src="http://evil.example/x">')] });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).toContain('without looking up any data');
  });
});

describe('useAskConversation', () => {
  afterEach(() => vi.restoreAllMocks());

  const LOCAL = { baseUrl: 'http://local/v1', includePersonal: true };
  const start = (initialProps: { v: string; settings: typeof LOCAL }) => {
    const client = new QueryClient();
    return renderHook(({ v, settings }) => useAskConversation(v, settings), {
      initialProps,
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
  };

  it('keeps an answer that arrives after switching away, and servers apart', async () => {
    let answer!: (value: { answer: string; sources: [] }) => void;
    const ask = vi.spyOn(api, 'ask').mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const hook = start({ v: 'v1', settings: LOCAL });
    act(() => hook.result.current.send('Q1'));
    expect(hook.result.current.asking).toBe('Q1');
    hook.rerender({ v: 'v2', settings: LOCAL });
    await act(async () => answer({ answer: 'A1', sources: [] }));
    expect(hook.result.current.turns).toEqual([]);
    hook.rerender({ v: 'v1', settings: LOCAL });
    expect(hook.result.current).toMatchObject({ turns: [{ answer: 'A1' }], asking: null });

    const cloud = { baseUrl: 'https://cloud/v1', includePersonal: false };
    hook.rerender({ v: 'v1', settings: cloud });
    act(() => hook.result.current.send('Q2'));
    expect(ask).toHaveBeenLastCalledWith(
      'v1',
      [{ role: 'user', content: 'Q2' }],
      cloud,
      expect.any(AbortSignal),
    );
  });

  it('never sends a conversation with places in it once they are left out', async () => {
    const ask = vi.spyOn(api, 'ask').mockResolvedValue({ answer: 'At Home', sources: [] });
    const hook = start({ v: 'v1', settings: LOCAL });
    await act(async () => hook.result.current.send('Q1'));
    expect(hook.result.current.turns).toHaveLength(1);
    const without = { ...LOCAL, includePersonal: false };
    hook.rerender({ v: 'v1', settings: without });
    await act(async () => hook.result.current.send('Q2'));
    expect(ask).toHaveBeenLastCalledWith(
      'v1',
      [{ role: 'user', content: 'Q2' }],
      without,
      expect.any(AbortSignal),
    );
  });

  it('moves to the new settings when they were changed elsewhere, saying so', async () => {
    const cloud = { ...ON, baseUrl: 'https://cloud/v1', includePersonal: false };
    const ask = vi.spyOn(api, 'ask').mockResolvedValueOnce({ answer: 'At Home', sources: [] });
    vi.spyOn(api, 'askSettings').mockResolvedValue(cloud);
    const hook = start({ v: 'v1', settings: LOCAL });
    await act(async () => hook.result.current.send('Q1'));
    ask.mockRejectedValue(new ApiError('Settings have changed', 409));
    await act(async () => hook.result.current.send('Q2'));
    await waitFor(() => expect(hook.result.current.asking).toBeNull());
    hook.rerender({ v: 'v1', settings: cloud });
    expect(hook.result.current).toMatchObject({
      turns: [],
      failed: { question: 'Q2', error: 'Settings have changed' },
    });
  });

  it('stops a question, and keeps it to try again', async () => {
    vi.spyOn(api, 'ask').mockImplementation((_vehicle, _messages, _settings, signal) => {
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      );
    });
    const hook = start({ v: 'v1', settings: LOCAL });
    act(() => hook.result.current.send('Q1'));
    await act(async () => hook.result.current.stop());
    expect(hook.result.current).toMatchObject({
      turns: [],
      asking: null,
      failed: { question: 'Q1', stopped: true },
    });
  });

  it('keeps a question that failed, to try again', async () => {
    vi.spyOn(api, 'ask').mockRejectedValue(new Error('No answer'));
    const hook = start({ v: 'v1', settings: LOCAL });
    await act(async () => hook.result.current.send('Q1'));
    expect(hook.result.current).toMatchObject({
      turns: [],
      asking: null,
      failed: { question: 'Q1', error: 'No answer' },
    });
  });
});

describe('AskPanel', () => {
  it('shows that a key is saved, and what is sent', () => {
    const html = render(ON, <AskPanel />);
    expect(html).toContain('placeholder="Saved"');
    expect(html).toContain('Remove key');
    expect(html).toContain('Never sent');
    expect(html).toContain('Sent only with “Include places and names” on');
  });

  /** The form with these settings saved, on a server that keeps what it's sent. */
  const open = (saved: AskSettingsDto) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(['askSettings'], saved);
    const put = vi
      .spyOn(api, 'setAskSwitch')
      .mockImplementation(async (change) => ({ ...saved, ...change }));
    vi.spyOn(api, 'askSettings').mockResolvedValue(saved);
    mount(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AskPanel />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return put;
  };
  const places = () => screen.getByRole('switch', { name: /places and names/ });
  const address = (value: string) =>
    fireEvent.change(screen.getByLabelText('API address'), { target: { value } });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('goes back to the default for another address', () => {
    open({ ...ON, includePersonal: false });
    const included = () => places().getAttribute('aria-checked');
    expect(included()).toBe('false');
    address('http://192.168.1.9/v1');
    expect(included()).toBe('true');
    address('https://api.openai.com/v1');
    expect(included()).toBe('false');
    address(ON.baseUrl);
    expect(included()).toBe('false');
  });

  it('saves a switch at once, without what else is being edited', async () => {
    const put = open(ON);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'half-typed' } });
    expect(screen.getByText('Not saved yet.')).toBeTruthy();
    fireEvent.click(places());
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith({ baseUrl: ON.baseUrl, includePersonal: false }),
    );
    await waitFor(() => expect(places().getAttribute('aria-checked')).toBe('false'));
  });

  it('shows a switch that failed to save, even while typing', async () => {
    let refuse!: (err: Error) => void;
    open(ON).mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    fireEvent.click(places());
    await waitFor(() => expect(refuse).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'typing' } });
    refuse(new Error('No connection'));
    expect(await screen.findByText('No connection')).toBeTruthy();
    expect(places().getAttribute('aria-checked')).toBe('true');
  });

  it('puts a switch back when it could not be saved', async () => {
    open(ON).mockRejectedValue(new Error('No connection'));
    fireEvent.click(places());
    expect(await screen.findByText('No connection')).toBeTruthy();
    expect(places().getAttribute('aria-checked')).toBe('true');
  });

  it('leaves a switch for Save while there is no model, or for another server', () => {
    const put = open({ ...ON, enabled: false, baseUrl: '', model: '' });
    fireEvent.click(screen.getByRole('switch', { name: /Show/ }));
    expect(screen.getByText('Not saved yet.')).toBeTruthy();
    address('https://api.openai.com/v1');
    fireEvent.click(places());
    expect(places().getAttribute('aria-checked')).toBe('true');
    expect(put).not.toHaveBeenCalled();
  });

  it('says how a test went beside the buttons', async () => {
    open(ON);
    const test = vi.spyOn(api, 'testAsk').mockResolvedValue({ ok: true, error: null });
    const button = screen.getByRole('button', { name: 'Test' });
    fireEvent.click(button);
    const good = await screen.findByText('Connection successful. Tool calling is supported.');
    expect(good.parentElement).toBe(button.parentElement);
    expect(good.getAttribute('role')).toBe('status');
    test.mockResolvedValue({ ok: false, error: 'Couldn’t reach it' });
    fireEvent.click(button);
    expect((await screen.findByText('Couldn’t reach it')).getAttribute('role')).toBe('alert');
  });

  it('warns about sending a key over an address that is not encrypted', () => {
    open(ON);
    expect(screen.queryByText(/isn’t encrypted/)).toBeNull();
    address('http://models.example.com/v1');
    expect(screen.getByText(/isn’t encrypted/)).toBeTruthy();
  });
});
