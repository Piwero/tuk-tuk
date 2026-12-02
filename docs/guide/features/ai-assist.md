# AI Assist (optional)

⏱ 4 min read · Off until you turn it on: Settings → AI helpers

**Do this first:** decide whether you want AI at all. Tuk Tuk works fully
without it. If you don't, skip to the [FAQ](../faq.md).

## What it's for

Saves typing and planning time. AI turns rough notes into tidy tasks and
proposes a plan for your day.

## The promise: it suggests, you decide

Every AI output is a **suggestion**. Nothing is saved or changed until you
click to accept it. The AI has no way to change your data on its own.

## Two features

| Feature | What it does | Runs on |
| --- | --- | --- |
| **Assist** (smart Quick-Add) | Type "dentist next Friday 3pm every 6 months" and get a draft task with date, repeat and reminder filled in. Press Enter to accept or Escape to discard. Works in English and Spanish. | The Assistant's provider and model, when you switch Assist on |
| **Assistant** (day planner) | Chat about your day. It reads your week and suggests tasks, time blocks and priorities, fitted around your meetings. You accept each suggestion one by one. | Any OpenAI-compatible service: OpenAI, Gemini, Ollama, etc. |

## Set up Assistant (5 min)

1. Get an API key from your provider (for example OpenAI).
2. **Settings → AI helpers → Assistant**.
3. Enter the **Base URL** (OpenAI: `https://api.openai.com/v1`), your **API key**
   and the **Assistant model** name (for example `gpt-4o-mini`). Save.
4. **Assistant** appears in the sidebar.

## Turn on Assist (1 min)

Assist has no model of its own. It uses the one you set for the Assistant.

1. Set up the Assistant first (above).
2. **Settings → AI helpers → Assist**, tick **Enable Assist**.

Assist is off until you turn it on, because each Quick-Add sends what you
typed to the Assistant's provider.

## Good to know

- **Privacy:** the Assistant sends your week's task titles, today's events,
  list and tag names, and habits to the provider you choose. Assist sends
  only the text you type into Quick-Add. Point the Assistant at Ollama to
  keep everything on your computer.
- **Chats aren't saved.** Refreshing the page clears the conversation.
- **Assist never slows you down much.** It waits at most 6 seconds. If the
  provider is slow or unreachable, the task is saved as typed.
- **Cost:** Ollama is free. Cloud providers charge per use, usually a few cents a day of planning.
- API keys are stored encrypted and never shown again after saving.

## Next

→ [Terminal app](cli.md)
