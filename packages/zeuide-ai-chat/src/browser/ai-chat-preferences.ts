/**
 * ZeuIDE AI preferences. Declares the `zeuide.ai.*` schema and a small helper
 * that reads the current (non-secret) config from the Theia PreferenceService
 * so it can be pushed to the backend. No API keys are ever stored here.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { PreferenceContribution, PreferenceSchema } from '@theia/core/lib/common/preferences/preference-schema';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { ZeuAIConfig } from '../common/protocol';

export const PREF_PROVIDER = 'zeuide.ai.provider';
export const PREF_MODEL = 'zeuide.ai.model';
export const PREF_BASE_URL = 'zeuide.ai.baseUrl';
export const PREF_COMPLETION_ENABLED = 'zeuide.ai.completion.enabled';
export const PREF_TEMPERATURE = 'zeuide.ai.temperature';
export const PREF_CODE_MODEL = 'zeuide.ai.codeModel';

export const zeuAiPreferenceSchema: PreferenceSchema = {
    properties: {
        [PREF_PROVIDER]: {
            type: 'string',
            enum: ['ollama', 'lmstudio', 'llamacpp', 'vllm', 'openai-compatible', 'gemini'],
            default: 'ollama',
            description: 'ZeuIDE AI provider. Local providers (ollama/lmstudio/llamacpp/vllm) need no API key. '
                + 'Cloud keys are read from the backend environment only (e.g. ZEUIDE_GEMINI), never the browser.'
        },
        [PREF_MODEL]: {
            type: 'string',
            default: '',
            description: 'Model id for chat/edit. Leave empty to auto-pick the first model the provider reports.'
        },
        [PREF_CODE_MODEL]: {
            type: 'string',
            default: '',
            description: 'Optional model override for code tasks (completion/codegen). Empty = use zeuide.ai.model.'
        },
        [PREF_BASE_URL]: {
            type: 'string',
            default: '',
            description: 'Override the provider base URL. Empty = provider default (e.g. http://localhost:11434 for Ollama).'
        },
        [PREF_COMPLETION_ENABLED]: {
            type: 'boolean',
            default: false,
            description: 'Enable AI inline (ghost-text) code completion. Off by default to avoid spamming the model. '
                + 'Toggles independently of the chat panel.'
        },
        [PREF_TEMPERATURE]: {
            type: 'number',
            default: 0.2,
            minimum: 0,
            maximum: 2,
            description: 'Sampling temperature for chat/edit requests.'
        }
    }
};

@injectable()
export class ZeuAIPreferenceContribution implements PreferenceContribution {
    readonly schema = zeuAiPreferenceSchema;
}

/** Reads the current AI config from preferences (non-secret fields only). */
@injectable()
export class ZeuAIConfigReader {

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    read(): ZeuAIConfig {
        const provider = this.preferences.get<string>(PREF_PROVIDER, 'ollama');
        const model = this.preferences.get<string>(PREF_MODEL, '');
        const baseUrl = this.preferences.get<string>(PREF_BASE_URL, '');
        const completionEnabled = this.preferences.get<boolean>(PREF_COMPLETION_ENABLED, false);
        const codeModel = this.preferences.get<string>(PREF_CODE_MODEL, '');
        const config: ZeuAIConfig = {
            provider: provider || 'ollama',
            model: model || '',
            baseUrl: baseUrl || '',
            completionEnabled: Boolean(completionEnabled)
        };
        if (codeModel) {
            config.taskModels = { completion: codeModel, codegen: codeModel };
        }
        return config;
    }

    get completionEnabled(): boolean {
        return this.preferences.get<boolean>(PREF_COMPLETION_ENABLED, false) ?? false;
    }

    get temperature(): number {
        return this.preferences.get<number>(PREF_TEMPERATURE, 0.2) ?? 0.2;
    }
}
