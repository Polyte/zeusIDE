# Windsurf (Devin Desktop) AI Models

Windsurf is now branded **Devin Desktop** (Cognition). Its models are **not**
exposed through a public, OpenAI-compatible API — they are only available
inside the Windsurf/Devin application. This file is a reference snapshot
(taken 2026-11) of the catalog so ZeuIDE users can decide whether to use the
same underlying providers directly (which ZeuIDE supports via the AI gateway).

## Cognition's own models

- **SWE-2** — Medium / High / Max reasoning variants (flagship coding model)
- **SWE-1.7** / **SWE-1.7 Lightning** (Cerebras-accelerated)
- **SWE-1-mini** — powers Tab completions (real-time latency)
- **swe-grep** — context retrieval / Fast Context
- **swe-check** — Quick Review (fast, lightweight code review)

## Third-party models (via Windsurf's catalog)

- **Anthropic**: Claude Fable 5.x, Opus 5.5 / 4.7, Sonnet 5.5 / 4.6
- **OpenAI**: GPT-6 Astra / Luna / Sol / Terra, GPT-5.6 / 5.5 / 5.4, GPT-5.3-Codex-Spark
- **Google**: Gemini 4 Argon / Carbon / Hydrogen, Gemini 3.8 / 3.7 Flash, Gemini 3.1 Pro
- **xAI**: Grok 4.5 / 4.7
- **Open / community**: Kimi K3, GLM-5.2 / 5.3, DeepSeek V4.1, Minimax M2.5

## Special routing modes

- **Fusion** — pairs a frontier "lead" model with a cheaper "sidekick" model
  (lead plans, sidekick writes/runs tests); each billed at its own rate. Paid
  plans only.
- **Adaptive** — router that picks a model per request to stretch quota.

## BYOK (Bring Your Own Key)

Supported for a limited set: Claude 4 Sonnet / Opus (with thinking variants),
using your own Anthropic/OpenAI key.

## Using these in ZeuIDE

There is no Windsurf endpoint to point ZeuIDE's gateway at. To get equivalent
models in ZeuIDE, configure the original provider directly:

| Windsurf model family | ZeuIDE provider to use |
|---|---|
| Claude (Anthropic) | OpenAI-compatible with Anthropic base URL, or a future Anthropic adapter |
| GPT (OpenAI) | OpenAI-compatible (`https://api.openai.com/v1`) |
| Gemini (Google) | Gemini provider (`https://generativelanguage.googleapis.com/v1beta`) |
| Grok (xAI) | OpenAI-compatible (`https://api.x.ai/v1`) |
| Kimi / GLM / DeepSeek | OpenAI-compatible (their respective base URLs) or OpenRouter |
| Local models | Ollama / LM Studio / llama.cpp / vLLM |

Add the relevant API key via the Model Manager (backend-only, never sent to the
browser) or the `ZEUIDE_*` environment variables.
