/**
 * How to set up the services people are likely to use. Only addresses and
 * steps: models come from the service itself, as their names change often.
 */
interface AskService {
  label: string;
  /** Empty where it depends on the user's own network. */
  baseUrl: string;
  placeholder: string;
  keyUrl?: string;
  steps: string[];
}

const LOCAL_ADDRESS =
  'Use that computer’s network address below. “localhost” would mean RivianMate’s own container.';

const services = {
  other: {
    label: 'Other or local server',
    baseUrl: '',
    placeholder: 'http://192.168.1.20:8000/v1',
    steps: [
      'Enter the address of an OpenAI-compatible API. It usually ends in /v1.',
      'Add a key if the server needs one, then choose a model.',
    ],
  },
  openai: {
    label: 'ChatGPT (OpenAI)',
    baseUrl: 'https://api.openai.com/v1',
    placeholder: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    steps: [
      'Create an API key and add credit. API use is billed separately: ChatGPT Plus doesn’t include it.',
      'Paste the key below, then choose a model. A small, inexpensive one is a good start.',
    ],
  },
  claude: {
    label: 'Claude (Anthropic)',
    baseUrl: 'https://api.anthropic.com/v1',
    placeholder: 'https://api.anthropic.com/v1',
    keyUrl: 'https://platform.claude.com/settings/keys',
    steps: [
      'Create an API key and add credit. API use is billed separately from a Claude Pro plan.',
      'Paste the key below, then choose a model. A Haiku model is a good, inexpensive start.',
    ],
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    placeholder: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    steps: [
      'Create an API key and add credit. One key works for models from many companies.',
      'In OpenRouter’s privacy settings, turn off providers that train on your data.',
      'Paste the key below, then choose a model.',
    ],
  },
  gemini: {
    label: 'Gemini (Google)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    placeholder: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    steps: [
      'Create an API key. On the free tier, Google uses what you send to improve its products, and people may read it. Turn on billing to avoid that.',
      'Paste the key below, then choose a model.',
    ],
  },
  ollama: {
    label: 'Ollama',
    baseUrl: '',
    placeholder: 'http://192.168.1.20:11434/v1',
    steps: [
      'Start Ollama with OLLAMA_HOST=0.0.0.0:11434, so other computers can reach it, and OLLAMA_CONTEXT_LENGTH=16384, as the usual 4096 is too short.',
      LOCAL_ADDRESS,
      'Choose a model that supports tools. No key is needed.',
    ],
  },
  lmstudio: {
    label: 'LM Studio',
    baseUrl: '',
    placeholder: 'http://192.168.1.20:1234/v1',
    steps: [
      'Load a model that supports tool use with a context length of at least 16384, start the server, and turn on “Serve on Local Network”.',
      LOCAL_ADDRESS,
      'Choose the model. A key is only needed if you turned on authentication.',
    ],
  },
} satisfies Record<string, AskService>;

export type AskServiceId = keyof typeof services;
export const ASK_SERVICES: Record<AskServiceId, AskService> = services;

/** The service a saved address belongs to; its own network's can't be told apart. */
export function serviceOf(baseUrl: string): AskServiceId {
  const ids = Object.keys(ASK_SERVICES) as AskServiceId[];
  return ids.find((id) => baseUrl !== '' && ASK_SERVICES[id].baseUrl === baseUrl) ?? 'other';
}
