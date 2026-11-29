/**
 * AI-tools preferences + startup configurer.
 *
 * The provider/model/baseUrl keys are the same `zeuide.ai.*` preferences the
 * ai-chat extension declares; we only add `zeuide.ai.embedModel` (the embeddings
 * model for the semantic index) so the schema is not declared twice. The
 * configurer reads the (non-secret) config and pushes it to BOTH backend
 * services on startup and whenever a `zeuide.ai.*` preference changes.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { PreferenceContribution, PreferenceSchema } from '@theia/core/lib/common/preferences/preference-schema';
import { PreferenceService, PreferenceChange } from '@theia/core/lib/common/preferences/preference-service';
import { AIToolsConfig, IndexService, ToolsService } from '../common/protocol';

export const PREF_PROVIDER = 'zeuide.ai.provider';
export const PREF_MODEL = 'zeuide.ai.model';
export const PREF_BASE_URL = 'zeuide.ai.baseUrl';
export const PREF_EMBED_MODEL = 'zeuide.ai.embedModel';

// Global security prefs — declared by zeuide-ai-chat's PreferenceContribution.
// Read-only here (not re-declared, to avoid a duplicate schema); forwarded so
// the shared security spine reflects them for tools + embeddings too.
export const PREF_LOCAL_ONLY = 'zeuide.security.localOnly';
export const PREF_SECRET_SCAN = 'zeuide.security.secretScanPolicy';

/** Only the embeddings-model key is declared here; the rest come from ai-chat. */
export const zeuAiToolsPreferenceSchema: PreferenceSchema = {
    properties: {
        [PREF_EMBED_MODEL]: {
            type: 'string',
            default: 'nomic-embed-text',
            description: 'Embeddings model for the ZeuIDE semantic index (Phase 5). '
                + 'Needs an embed-capable model pulled on the provider, e.g. `ollama pull nomic-embed-text`.'
        }
    }
};

@injectable()
export class ZeuAIToolsPreferenceContribution implements PreferenceContribution {
    readonly schema = zeuAiToolsPreferenceSchema;
}

@injectable()
export class ZeuAIToolsConfigReader {

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    read(): AIToolsConfig {
        return {
            provider: this.preferences.get<string>(PREF_PROVIDER, 'ollama') || 'ollama',
            model: this.preferences.get<string>(PREF_MODEL, 'qwen3.5:9b') || 'qwen3.5:9b',
            baseUrl: this.preferences.get<string>(PREF_BASE_URL, '') || '',
            embedModel: this.preferences.get<string>(PREF_EMBED_MODEL, 'nomic-embed-text') || 'nomic-embed-text',
            // Pass through as-is (may be undefined if the global schema isn't
            // loaded); the backend only overrides the shared spine when a value
            // is provided, so it never clobbers what ai-chat set.
            localOnly: this.preferences.get<boolean>(PREF_LOCAL_ONLY),
            secretScanPolicy: this.preferences.get<'off' | 'warn' | 'block'>(PREF_SECRET_SCAN)
        };
    }
}

@injectable()
export class ZeuAIToolsConfigurer implements FrontendApplicationContribution {

    @inject(IndexService)
    protected readonly indexService: IndexService;

    @inject(ToolsService)
    protected readonly toolsService: ToolsService;

    @inject(ZeuAIToolsConfigReader)
    protected readonly configReader: ZeuAIToolsConfigReader;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    async onStart(): Promise<void> {
        await this.push();
        this.preferences.onPreferenceChanged((e: PreferenceChange) => {
            if (e.preferenceName.startsWith('zeuide.ai.') || e.preferenceName.startsWith('zeuide.security.')) {
                void this.push();
            }
        });
    }

    protected async push(): Promise<void> {
        const config = this.configReader.read();
        try {
            await this.indexService.configure(config);
        } catch {
            /* backend may not be ready; next change retries */
        }
        try {
            await this.toolsService.configure(config);
        } catch {
            /* backend may not be ready; next change retries */
        }
    }
}
