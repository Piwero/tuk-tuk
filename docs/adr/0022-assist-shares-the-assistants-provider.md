# Assist shares the Assistant's provider, behind its own off-by-default switch

## Status

Accepted. Amends:

- [0005](0005-assist-local-suggest-only-ephemeral.md): Assisted Capture no
  longer runs against a local Ollama. It sends the typed text to the
  Assistant's provider and model. Suggest-only, persists-nothing, code-side
  resolution of dates and RRULEs, and English/Spanish support are unchanged.
- [0009](0009-assistant-cloud-chat-suggest-only.md): reverses the rejected
  option "One provider setting for the whole Assist family".

## Context

Assist had its own Ollama base URL and model, configured apart from the
Assistant's OpenAI-compatible provider. In practice the owner wants to pick
any model, not only one Ollama serves, and keeping two provider setups in
step was friction for no gain: the Assistant's provider can already point at
Ollama for anyone who wants local inference.

## Decision

- Assist has no provider or model of its own. Assisted Capture makes one
  strict structured-output `/chat/completions` call to the Assistant's base
  URL and model with its API key, and nothing else.
- Assist keeps one setting: `assist_enabled`, per User, **off by default**.
  The upgrade drops the Ollama URL and model and leaves the switch off for
  everyone, including Users who had Ollama set up, because their Quick-Add
  text would now go to whatever provider the Assistant uses. That is theirs
  to opt in to.
- Assist is available only when it's switched on *and* the Assistant's
  provider is configured and reachable. It doesn't depend on the Assistant
  section's visibility toggle: hiding the Assistant page doesn't stop
  Quick-Add parsing.
- Only the typed text goes to the provider. List and Tag names are matched
  server-side, never sent.
- The blocking budget rises from 4 s to 6 s on the backend (8 s client
  backstop), since a hosted model is slower than a local one. Every failure
  still degrades to saving the text as typed.

## Consequences

- The `ASSIST_OLLAMA_BASE_URL` / `ASSIST_MODEL` env import is gone. A
  leftover value in `.env` is ignored.
- Every Quick-Add submit with Assist on is a metered call when the provider
  is hosted. The objection 0009 raised still stands; the off-by-default
  switch is the answer to it.
- Settings shows one Assist checkbox with an explanation, disabled until the
  Assistant has a provider.
