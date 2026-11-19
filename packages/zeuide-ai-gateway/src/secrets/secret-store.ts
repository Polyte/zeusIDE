/**
 * Secure key storage abstraction.
 *
 * IMPORTANT: keys are secrets. Nothing in this module (or anywhere in the
 * gateway) logs key values. The gateway references keys only through this
 * interface and the KeyProvider resolver.
 *
 * Implementations here:
 *   - InMemorySecretStore: process-lifetime map (tests, ephemeral sessions).
 *   - EnvSecretStore:      reads from process.env with a configurable prefix.
 *
 * TODO (belongs in the Theia layer, NOT this package):
 *   - OsKeychainSecretStore backed by the OS keychain (keytar / libsecret /
 *     Windows Credential Manager / macOS Keychain). It must live where native
 *     modules and the Electron main process are available. See GATEWAY-NOTES.md.
 */

export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class InMemorySecretStore implements SecretStore {
  private readonly map = new Map<string, string>();

  constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [k, v] of Object.entries(initial)) this.map.set(k, v);
    }
  }

  async get(key: string): Promise<string | undefined> {
    return this.map.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
}

export interface EnvSecretStoreOptions {
  /** Prefix prepended to the key, e.g. "ZEUIDE_". Default "". */
  prefix?: string;
  /** Uppercase the key and replace non-alphanumerics with "_". Default true. */
  normalize?: boolean;
  /** The environment object. Default process.env. */
  env?: Record<string, string | undefined>;
}

/**
 * Reads secrets from environment variables. By default, key "openrouter" maps to
 * env var "OPENROUTER". With a prefix of "ZEUIDE_", it maps to "ZEUIDE_OPENROUTER".
 * `set`/`delete` mutate the in-process env only (useful for tests); they do not
 * persist, which is the correct and safe behaviour for an env-backed store.
 */
export class EnvSecretStore implements SecretStore {
  private readonly prefix: string;
  private readonly normalize: boolean;
  private readonly env: Record<string, string | undefined>;

  constructor(opts: EnvSecretStoreOptions = {}) {
    this.prefix = opts.prefix ?? '';
    this.normalize = opts.normalize ?? true;
    this.env = opts.env ?? process.env;
  }

  private varName(key: string): string {
    const base = this.normalize ? key.toUpperCase().replace(/[^A-Z0-9]+/g, '_') : key;
    return `${this.prefix}${base}`;
  }

  async get(key: string): Promise<string | undefined> {
    return this.env[this.varName(key)];
  }

  async set(key: string, value: string): Promise<void> {
    this.env[this.varName(key)] = value;
  }

  async delete(key: string): Promise<void> {
    delete this.env[this.varName(key)];
  }
}

/** Convenience: a KeyProvider resolver bound to a store and key name. */
export function secretKeyProvider(
  store: SecretStore,
  key: string,
): () => Promise<string | undefined> {
  return () => store.get(key);
}
