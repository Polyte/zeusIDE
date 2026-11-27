# Free LLM Providers You Can Use in ZeuIDE

ZeuIDE's AI gateway already supports OpenAI-compatible endpoints, Gemini, and
Ollama. That means most "free LLM APIs" can be plugged in today by choosing
the `openai-compatible` (or `gemini`) provider in the AI Model Manager and
setting the base URL + API key. No new code is required.

Limits below are as published on the providers' own pages (Nov 2026) and
change frequently — re-check before relying on them. "No card" means no
payment method required to start.

## Providers with a free tier (no card)

| Provider | Base URL (OpenAI-compatible) | Free allowance | Sign-up | Notes |
|---|---|---|---|---|
| **Google Gemini API** | `https://generativelanguage.googleapis.com/v1beta/openai/` | Free tier on Flash / Flash-Lite / 2.5 Pro / Gemma; limits shown per project in AI Studio | Google account | Use the `gemini` provider kind in ZeuIDE for native support. Free-tier content may be used to improve Google's products. |
| **Groq** | `https://api.groq.com/openai/v1` | 30 RPM, 1,000 req/day, 8K TPM, 200K tokens/day per model | Email | Fast inference. Models: `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, Whisper. |
| **OpenRouter** | `https://openrouter.ai/api/v1` | 20 RPM, 50 req/day (1,000/day after a one-time $10 credit purchase) on any `:free` model | Email | One key, many models. Free list rotates monthly; pick IDs ending in `:free`. |
| **Cloudflare Workers AI** | `https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/ai/v1` | 10,000 Neurons/day, 300 RPM (resets 00:00 UTC) | Cloudflare account | Newer GLM-5.x / Kimi K2.6 / DeepSeek V4 require a paid billing method; GPT-OSS 120B, Qwen3.8 27B, Llama 3.3 70B, Gemma 4 stay free. |
| **NVIDIA NIM** | `https://integrate.api.nvidia.com/v1` | Rate-limited per model (console-only); trial, no card, phone verification in some countries | NVIDIA Developer Program | 80+ open models (Llama, Kimi, GLM, DeepSeek, Nemotron). Inputs/outputs may be logged. |
| **Mistral** | `https://api.mistral.ai/v1` | $10/month in API credits (free tier) | Email | Training on by default; opt-out available. |
| **SambaNova** | `https://api.sambanova.ai/v1` | 20 RPM, 20 req/day, 200K tokens/day per model | Email | Production-grade models: DeepSeek-V3.1, Llama-3.3-70B, gpt-oss-120b. |
| **Hugging Face Inference** | `https://router.huggingface.co/v1` | $0.10/month in credits | HF account | 200+ models; limits depend on upstream provider. |
| **Z.ai (GLM)** | `https://api.z.ai/api/paas/v4` | Free tier (rate limits console-only) | Email | `glm-4.7-flash` and GLM Flash variants. |
| **Cerebras** | `https://api.cerebras.ai/v1` | $5 trial credit, expires 30 days; 5 RPM | Card required for trial | Not a permanent free tier. |
| **Cohere** | `https://api.cohere.com/v2` | 20 RPM chat, 1,000 API calls/month (trial key) | Email | Trial only. |

## Completely free / no-account options

- **Ollama** (local) — `http://localhost:11434`. Run models on your own machine;
  ZeuIDE has native Ollama support. No key, no limits, no data leaving the box.
- **LM Studio / llama.cpp / vLLM** — local OpenAI-compatible servers ZeuIDE
  already supports out of the box.

## How to plug a free provider into ZeuIDE

1. Open **View → Developer Dashboard → Model Manager** (or the AI chat settings).
2. Set provider to `openai-compatible` (or `gemini` for Google).
3. Paste the base URL from the table above.
4. Paste your API key (stored backend-only; never sent to the browser).
5. Pick a model ID (e.g. `openai/gpt-oss-120b` on Groq, or any `:free` id on
   OpenRouter).

## Recommended "zero-cost" starter combo

- **Everyday coding**: Groq `openai/gpt-oss-120b` (fast, 1K req/day) or
  OpenRouter `:free` models.
- **Long context / reasoning**: Google Gemini `gemini-3.8-flash` (free tier,
  1M context) via the `gemini` provider.
- **Private / offline**: Ollama with `qwen2.5-coder` or `deepseek-coder`.

## Caveats

- Free tiers change often (models get retired, limits shrink). Re-verify on
  the provider's own page before building on one.
- Some providers use free-tier data for training (Google, Mistral) — avoid
  sending sensitive code.
- OpenRouter's free list rotates monthly and a negative balance blocks even
  free models.
