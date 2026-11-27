# Venice AI in ZeuIDE

## Why the browser endpoint does not work

The first Venice integration was built from `venice.ai.har` and targeted the
site's own chat API:

```
POST https://outerface.venice.ai/api/inference/chat/agents/venice?agentModelId=<model>&allowPaidImages=true&paidImagesMode=allow
```

Live analysis of `https://venice.ai/chat/agent` (REA, November 2026) confirmed
that this endpoint still exists in the web app, but it now rejects headless
requests outright:

```
HTTP 403
{"error":"Programmatic use of this API is forbidden by TOS. Continued attempted
use will result in suspension of service. See https://docs.venice.ai for
documentation on Venice's programmatic API."}
```

The web app signs those requests with a short-lived `x-venice-client-attestation`
header minted by browser integrity checks
(`POST /api/app/user/client_attestation/mint`). Replaying a captured header (or
minting one from a headless browser) does not make this a supported integration.
`VeniceProvider` is kept in the gateway only as a reference implementation of
that browser protocol; it is not what the IDE uses.

## Supported integration

ZeuIDE's `venice` provider now uses Venice's **official OpenAI-compatible API**:

- Base URL: `https://api.venice.ai/api/v1`
- Chat: `POST /chat/completions` (streaming SSE, standard OpenAI shape)
- Models: `GET /models` (public, no key required)
- Auth: `Authorization: Bearer <VENICE_API_KEY>`

Create an inference API key at https://venice.ai/settings/api and store it in
ZeuIDE like any other cloud key (Model Manager key field or the backend secret
store). The Model Manager publishes a key entered in its UI to all backend AI
services, so it also works in AI chat, Agent Mode and AI tools. For headless
installs set `ZEUIDE_VENICE` (the name the services' `EnvSecretStore` reads);
`ZEUIDE_VENICE_API_KEY` and `VENICE_API_KEY` are accepted as aliases. Keep the
key backend-only; never put it in browser code.

### HTTP 402

Venice returns **402 Payment Required** for *missing* credentials as well as for
an insufficient balance — unlike most APIs, an unauthenticated call is not 401.
If every model returns `402 {"error":"Authentication required"}`, no
`Authorization: Bearer …` header is reaching Venice: set the key as described
above and restart the IDE. A key that is present but invalid returns 401;
insufficient credits, or a key-level spend limit, return 402 with a different
message. The IDE now includes that message in the error text.

`ZEUIDE_VENICE_BASE_URL` can override the base URL. Model IDs should be read
from `GET https://api.venice.ai/api/v1/models` because Venice adds and retires
models frequently; `deepseek-v4-1-flash-uncensored` from the original capture is
still listed.

## Selecting it

Set `zeuide.ai.provider = "venice"` (AI chat, Agent Mode and AI tools share the
preference), or choose **Venice** in the Model Manager. Also **clear
`zeuide.ai.model`** (or set it to a Venice model ID such as
`deepseek-v4-1-flash-uncensored`): a leftover model from a previous provider
(e.g. `qwen2.5:0.5b`) is sent verbatim and Venice will report it as unknown.
Leaving the field empty makes ZeuIDE auto-pick a model from `GET /models`.
Venice is classified as a cloud provider by the egress gate.
