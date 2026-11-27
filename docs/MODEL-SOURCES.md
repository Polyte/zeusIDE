# Model sources in ZeuIDE

ZeuIDE can get models from several places. Pick one with the shared
`zeuide.ai.provider` preference (AI chat, Agent Mode and the AI tools all read
it) or choose it in the Model Manager.

| Provider | Source | Key needed | Notes |
|---|---|---|---|
| `ollama` | Local Ollama at `http://localhost:11434` | No | Default. Models install with the Model Manager's Pull action. |
| `lmstudio`, `llamacpp`, `vllm` | Other local OpenAI-compatible servers | No | Set `zeuide.ai.baseUrl` if non-default. |
| `opencode` | OpenCode Zen, `https://opencode.ai/zen/v1` | Optional | `/v1/models` is public; free chat is rate-limited. A Zen key can go in the backend secret store or `ZEUIDE_OPENCODE` / `OPENCODE_API_KEY`. |
| `nvidia` | NVIDIA AI Endpoints / NIM, `https://integrate.api.nvidia.com/v1` | Yes | OpenAI-compatible. Mistral models appear as `mistralai/...`. Key: `nvapi-…` in the backend secret store or `ZEUIDE_NVIDIA` / `NVIDIA_API_KEY`. |
| `venice` | Venice official API, `https://api.venice.ai/api/v1` | Yes | See [VENICE.md](VENICE.md). A missing key returns HTTP 402. |
| `unified` | Ollama + OpenCode + NVIDIA + Venice | Only for the cloud ones | One catalog; see below. |

## Broken endpoints/models are removed automatically

Health checks only prove `/v1/models` answered; they do not prove a chat request
works. ZeuIDE now records the result of REAL dispatches in
`~/.zeuide/availability.json`:

- A cloud provider with no backend key is hidden (Venice, NVIDIA, OpenCode,
  Gemini, Groq, OpenRouter).
- A model that fails a ping or a chat/agent run is hidden from Model Manager,
  chat and Agent Mode lists, and is never auto-picked.
- A success clears the failure, so the model comes back automatically.

Use **Reset hidden** in Model Manager to re-test everything, or run:

```bash
node scripts/prune-models.mjs
```

That script pings every local Ollama model and writes the results to the shared
registry. Nothing is mocked and no key is printed or stored in the repo.

## Unified catalog

`unified` is the recommended way to browse everything at once. It prefixes
each model id with its source:

```
ollama/qwen2.5:0.5b
opencode/big-pickle
nvidia/mistralai/mistral-large-latest
venice/deepseek-v4-1-flash-uncensored
```

Set `zeuide.ai.provider = "unified"` and either leave `zeuide.ai.model` empty
(the first listed model is used) or pick one of those namespaced ids. Requests
are routed back to the source named in the prefix; an unknown prefix is
rejected rather than silently sent to another provider.

## Verify a model before using it

Every model row in **Model Manager** has a **Ping** button. It sends a real,
minimal chat request (`Reply with exactly PONG`, `maxTokens: 64`) through the
same backend path chat uses — including backend keys and the egress gate — and
shows the reply and latency. A green line means that exact model works now; a
red line shows the real error (for example Venice's HTTP 402 without a key).

You can also run the same check from a terminal:

```bash
npm run ping:model                                  # local default
node scripts/ping-model.mjs ollama/qwen3.5:9b unified
node scripts/ping-model.mjs --list unified           # list all 260 models
```

Example successful output:

```
--- ping request ---
{ "provider": "unified", "model": "ollama/qwen2.5:0.5b",
  "messages": [...], "temperature": 0, "maxTokens": 64 }
--------------------

reply:   PONG
status:  OK
latency: 2845ms
```

Note: `/v1/models` only proves a catalog answered. Ping proves the full chat
path works.

## Notes

- Cloud providers are deny-by-default in the egress gate. Global consent has to
  be recorded for `opencode`, `venice` and `unified` before they can send data.
  `unified` is classified as cloud even though Ollama is local, because it can
  route a request to a remote model.
- Keys stay in the backend. They can be entered in Model Manager (they are then
  shared with chat, Agent Mode and tools), or supplied with `ZEUIDE_VENICE` /
  `ZEUIDE_OPENCODE` / `ZEUIDE_NVIDIA` environment variables. Never paste a key
  into chat or a code file; if you do, revoke and rotate it at the provider.
- If a cloud provider is unavailable, its models simply do not appear in the
  unified list; local Ollama models still work.
