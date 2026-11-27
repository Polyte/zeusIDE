/**
 * Endpoint SDK for the AI services used by the TRAE IDE
 * (`TRAE-linux-x64.deb`).
 *
 * The hostnames below were extracted from the shipped package (main ELF plus
 * `resources/app/extensions/ai-completion` and `resources/app/modules/ai-agent/libai_agent.so`
 * via static string analysis with REA; see the analysis notes for provenance).
 *
 * What is known:
 * - Aha (AI completion/chat) service hosts: a0ai-api.byteintlapi.com (default),
 *   bytegate-sg.byteintlapi.com / copilot-sg.byteintl.net (sg), chatverse-us.*
 *   / copilot-sg-og.byteintl.net (us), libraweb-va/sg.tiktok.com, mcs.byteoversea.net,
 *   sgali/maliva-mcs.byteoversea.com, mcs.zijieapi.com (fallback).
 * - AI agent tool-host: aipa(.ws-online).bytedance.net + api-bytedoc-*.
 * - Extension gallery / login: https://api.trae.ai.
 *
 * What is NOT known from static analysis: the exact request/response wire
 * shapes per service. This module is a region-aware, authenticated JSON
 * transport over the discovered endpoints — typed convenience methods can be
 * layered on top once the schemas are verified against the target build.
 */
import type { KeyProvider, FetchLike } from './http.js';
import type { HttpContext } from './http.js';
import { getJSON, postJSON, resolveKey, bearer } from './http.js';
import type {
  ChatChunk,
  ChatOptions,
  ChatRequest,
  HealthStatus,
  LLMProvider,
  ModelInfo,
} from '../core/types.js';

export interface TraeEndpointsConfig {
  /** Region key, e.g. "default", "sg", "us", "ws". Defaults to "default". */
  region?: string;
  /** API key or lazy resolver; sent as a Bearer token when present. */
  apiKey?: KeyProvider;
  /** Inject a custom fetch (tests / proxies). Defaults to global fetch. */
  fetch?: FetchLike;
}

export const TRAE_ENDPOINTS = {
  'aha-completion': {
    description:
      'Aha AI completion/chat service (TRAE IDE: resources/app/extensions/ai-completion, aiserver/*)',
    regions: {
      default: ['https://a0ai-api.byteintlapi.com'],
      sg: ['https://bytegate-sg.byteintlapi.com', 'https://copilot-sg.byteintl.net'],
      us: [
        'https://chatverse-us.byteintl.net',
        'https://chatverse-us-prod.byteintl.net',
        'https://copilot-sg-og.byteintl.net',
      ],
      fallback: [
        'https://libraweb-va.tiktok.com',
        'https://libraweb-sg.tiktok.com',
        'https://mcs.byteoversea.net',
        'https://sgali-mcs.byteoversea.com',
        'https://maliva-mcs.byteoversea.com',
        'https://mcs.zijieapi.com',
      ],
    },
    /** Path fragments observed as strings in the extension (not full APIs). */
    knownPaths: [
      'abort_chat_session',
      'accept_completion',
      'call-completion',
      'chat_input_completion',
      'chat_input_completion_accept',
      'chat_query_completion',
      'chat_query_completion_finish',
    ],
  },
  'ai-agent': {
    description:
      'AI agent tool host (TRAE IDE: resources/app/modules/ai-agent/libai_agent.so, libtoolhost.so)',
    regions: {
      default: ['https://aipa.bytedance.net', 'https://aipa-api.bytedance.net'],
      ws: ['https://aipa-ws-online.bytedance.net'],
    },
  },
  'trae-gallery': {
    description: 'TRAE extension gallery / extension login (outerExtensionGallery base)',
    regions: { default: ['https://api.trae.ai'] },
  },
} as const;

export type TraeEndpointService = keyof typeof TRAE_ENDPOINTS;

export interface TraeEndpointsOptions extends TraeEndpointsConfig {}

/**
 * Region-aware client over the TRAE AI endpoint registry. Methods:
 * baseUrls(service), baseUrl(service), request(service, path, opts).
 */
export class TraeEndpoints {
  readonly id = 'trae';
  private readonly region: string;
  private readonly apiKey: KeyProvider | undefined;
  private readonly ctx: HttpContext;

  constructor(cfg: TraeEndpointsConfig = {}) {
    this.region = cfg.region ?? 'default';
    this.apiKey = cfg.apiKey;
    this.ctx = { fetch: cfg.fetch ?? fetch, providerId: this.id };
  }

  /** Hosts configured for a service and the selected region (first wins). */
  baseUrls(service: TraeEndpointService): readonly string[] {
    const regions = TRAE_ENDPOINTS[service].regions as Record<string, readonly string[]>;
    const selected = regions[this.region] ?? regions['fallback'];
    const out = [...(selected ?? []), ...(regions['default'] ?? [])].filter(
      (h, i, a) => h && a.indexOf(h) === i,
    );
    if (out.length === 0) {
      throw new Error(`No hosts for service "${service}" region "${this.region}"`);
    }
    return out;
  }

  /** Primary host for a service in the selected region. */
  baseUrl(service: TraeEndpointService): string {
    return this.baseUrls(service)[0] as string;
  }

  /** Path fragments known from the TRAE extension (from static analysis). */
  get ahaPaths(): readonly string[] {
    return TRAE_ENDPOINTS['aha-completion'].knownPaths;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const key = await resolveKey(this.apiKey);
    return { ...bearer(key) };
  }

  /**
   * One JSON request against a discovered host. `path` starts with "/".
   * Returns the parsed body; throws ProviderHttpError on non-2xx.
   */
  async request<T = unknown>(
    service: TraeEndpointService,
    path: string,
    opts: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  ): Promise<T> {
    const url = this.baseUrl(service) + path;
    const headers = await this.authHeaders();
    if (opts.body !== undefined) {
      return postJSON<T>(this.ctx, url, opts.body, headers, opts.signal);
    }
    return getJSON<T>(this.ctx, url, headers, opts.signal);
  }
}

/**
 * LLMProvider adapter over the TRAE endpoints. Models listed by the Aha
 * service are best-effort (its enumerable model list is not part of the
 * statically observed surface). Chat requests are NOT implemented — use
 * {@link TraeEndpoints.request} against the discovered hosts.
 */
export class TraeProvider implements LLMProvider {
  readonly id = 'trae';
  readonly endpoints: TraeEndpoints;

  constructor(cfg: TraeEndpointsConfig = {}) {
    this.endpoints = new TraeEndpoints(cfg);
  }

  /** Primary Aha host for the selected region. */
  baseUrl(): string {
    return this.endpoints.baseUrl('aha-completion');
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const res = await this.endpoints.request<{ data?: Array<{ id?: string }> }>(
        'aha-completion',
        '/models',
      );
      const ids = (res?.data ?? [])
        .map(m => m.id)
        .filter((id): id is string => typeof id === 'string');
      if (ids.length > 0) {
        return ids.map(id => ({ id }));
      }
    } catch {
      /* listing is best-effort — the discovered host still applies */
    }
    return [];
  }

  async *chat(_req: ChatRequest, _opts?: ChatOptions): AsyncIterable<ChatChunk> {
    throw new Error(
      'TRAE chat is not implemented — use TraeEndpoints.request() against the discovered hosts',
    );
  }

  async health(): Promise<HealthStatus> {
    return { ok: true, detail: `registry transport -> ${this.baseUrl()}` };
  }
}

export function createTrae(cfg: TraeEndpointsConfig = {}): TraeProvider {
  return new TraeProvider(cfg);
}
