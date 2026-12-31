---
title: AI Assistant
description: Ask questions about your vehicle's data, answered by a model you choose.
---

# AI Assistant

Ask questions like "How does cold weather go with my efficiency?" and get an answer from your own
data. It's off until you choose a model, which can run on your own network or with a service such as
ChatGPT, Claude or OpenRouter. It works for vehicles from your Rivian account, not TeslaMate's.

## What you can ask

These examples are on the page too, under **AI Assistant** in the menu once it's on. Choose one or
ask your own, with any dates you like, and follow up on the answers.

**Drives**

- How far did I drive last month?
- What were my five longest drives?
- Which drive mode do I use most?

**Places and people**

- Where do I drive most often?
- Where have I charged away from home?
- How far has each driver driven?

**Efficiency, weather and hills**

- Which month was I most efficient?
- How does cold weather go with my efficiency?
- How do hills go with my efficiency?

**Charging and cost**

- How much did I charge at home this month?
- What have I spent on charging, month by month?
- How much of my charging is away from home?

**Battery and range**

- How much range do I have right now?
- Has my battery capacity changed?
- How much energy does it use while parked?

**Tires**

- What are my tire pressures now?
- How have my tire pressures changed?
- Is one tire losing air faster than the others?

Questions about places and people need **Include places and names**, below. It can't see the routes
you took or exact coordinates, change your data, or control the vehicle.

Under an answer you also get what it was based on, drawn from your own data rather than by the
model:

- **Figures and charts** for totals and trends. Where there's more than one thing to chart, such as
  distance and efficiency, switch between them above the chart.
- **Drives and charges** in a list. Select one to see its route or charging curve, and **Open in
  Drives** or **Open in Charging** to go to it.

It shows the last three things looked up; **Data used** has them all.

Follow-up questions work: the last nine questions and answers go along with a new one, so you can
ask "And in October?" The conversation stays while you use other pages, until you reload the app or
select **New conversation**. It's never saved.

Answers can be wrong. **Data used**, the table icon under each one, shows the figures the model was
given.

## Set it up

1. Open **Settings → AI Assistant** and choose a **Service**. Its address is filled in where it's
   always the same.
2. Paste an **API key** if the service needs one.
3. Select **Show available models** and choose one, or type its name.
4. Select **Test**. It checks that the model answers and can look things up, without sending vehicle
   data.
5. Turn on **Show AI Assistant** and save. The page appears in the menu.

RivianMate only makes outgoing requests to the model's server. It doesn't need to be reachable from
the internet, even with a cloud service.

## Places and names

**Include places and names** in **Settings → AI Assistant** lets answers use where you drove and
charged, addresses, driver names and your vehicle's name.

- It starts **on** for a model on your own network: an address such as `192.168.1.20`, `localhost`,
  or a name such as `nas` or `nas.local`.
- It starts **off** for any other address, including a public name that leads to your own server.

You can change it either way. The choice is for that server only: a new address starts from its own
default. Turn it off if a server on your network passes questions on to a cloud service, as Ollama's
cloud models do.

## Services

| Service            | API address                                               | API key                                                          |
| ------------------ | --------------------------------------------------------- | ---------------------------------------------------------------- |
| ChatGPT (OpenAI)   | `https://api.openai.com/v1`                               | [platform.openai.com](https://platform.openai.com/api-keys)      |
| Claude (Anthropic) | `https://api.anthropic.com/v1`                            | [platform.claude.com](https://platform.claude.com/settings/keys) |
| OpenRouter         | `https://openrouter.ai/api/v1`                            | [openrouter.ai](https://openrouter.ai/settings/keys)             |
| Gemini (Google)    | `https://generativelanguage.googleapis.com/v1beta/openai` | [aistudio.google.com](https://aistudio.google.com/apikey)        |
| Ollama             | `http://<computer's address>:11434/v1`                    | Not needed                                                       |
| LM Studio          | `http://<computer's address>:1234/v1`                     | Only if you turned on authentication                             |

- **ChatGPT:** API use is billed separately. ChatGPT Plus doesn't include it.
- **Claude:** API use is billed separately from a Claude Pro plan. Anthropic describes its
  OpenAI-compatible API as mainly for testing and comparing models.
- **OpenRouter:** one key works for models from many companies, and the list shows only those that
  can look things up. To avoid providers that train on your data, turn them off in its
  [privacy settings](https://openrouter.ai/settings/privacy).
- **Gemini:** on the free tier, Google uses what you send to improve its products, and people may
  read it. With billing turned on, it doesn't.

Any other server with an OpenAI-compatible API works too, if its model supports tool calling. Choose
**Other or local server**.

## Models on your own network

Use the computer's network address, not `localhost`: inside Docker, that means RivianMate's own
container.

**Ollama** only accepts connections from its own computer, and its usual context of 4,096 tokens is
too short for the figures looked up. Set both when starting it, and use a model that supports tools:

```bash
OLLAMA_HOST=0.0.0.0:11434 OLLAMA_CONTEXT_LENGTH=16384 ollama serve
```

**LM Studio:** load the model with a context length of at least 16,384, start the server, and turn
on **Serve on Local Network**.

Both then accept requests from anything on your network, so don't forward their ports to the
internet.

## What is sent

See [Privacy & security](../privacy-security.md) for exactly what the model receives.

## Troubleshooting

| Message                                       | What to do                                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Couldn't reach the model's server             | Check the address. For a local model, check that it isn't `localhost` and that the server accepts connections from other computers |
| The model's server refused the API key        | Create a new key, and check it belongs to the chosen service                                                                       |
| The model answered but didn't call a function | Choose a model that supports tool calling, or turn it on in the model's server                                                     |
| The model took too long to answer             | Choose a smaller or faster model                                                                                                   |
