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
            model: this.preferences.get<string>(PREF_MODEL, '') || '',
            baseUrl: this.preferences.get<string>(PREF_BASE_URL, '') || '',
            embedModel: this.preferences.get<string>(PREF_EMBED_MODEL, 'nomic-embed-text') || 'nomic-embed-text'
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
            if (e.preferenceName.startsWith('zeuide.ai.')) {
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
