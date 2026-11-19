/**
 * Dashboard / Model Manager preferences.
 *
 * The core `zeuide.ai.*` schema (provider / model / baseUrl / codeModel …) is
 * already declared by zeuide-ai-chat; we only READ those here. We ADD one new
 * preference, `zeuide.ai.tasks`, a plain map of task-kind -> model id, so the
 * Model Manager's per-task overrides are persisted and picked up by the rest of
 * the IDE. No API keys are ever stored in preferences (they go to the backend
 * via ModelManagerService.setApiKey, write-only).
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { PreferenceContribution, PreferenceSchema } from '@theia/core/lib/common/preferences/preference-schema';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { PreferenceScope } from '@theia/core/lib/common/preferences/preference-scope';
import { ModelManagerConfig } from '../common/model-manager-protocol';

export const PREF_PROVIDER = 'zeuide.ai.provider';
export const PREF_MODEL = 'zeuide.ai.model';
export const PREF_BASE_URL = 'zeuide.ai.baseUrl';
export const PREF_CODE_MODEL = 'zeuide.ai.codeModel';
export const PREF_TASKS = 'zeuide.ai.tasks';

/** Task kinds the per-task selector offers (mirrors the gateway TaskKind set). */
export const TASK_KINDS = ['chat', 'completion', 'codegen', 'debug', 'review', 'agent', 'embeddings'];

export const zeuDashboardPreferenceSchema: PreferenceSchema = {
    properties: {
        [PREF_TASKS]: {
            type: 'object',
            default: {},
            description:
                'Per-task model overrides, as a map of task kind (chat/completion/codegen/'
                + 'debug/review/agent/embeddings) to model id. Set from the ZeuIDE Model Manager. '
                + 'An empty / missing entry falls back to zeuide.ai.model.',
            additionalProperties: { type: 'string' },
        },
    },
};

@injectable()
export class ZeuDashboardPreferenceContribution implements PreferenceContribution {
    readonly schema = zeuDashboardPreferenceSchema;
}

/** Reads the current (non-secret) Model Manager config from preferences, and
 * writes provider/model/baseUrl/task-override selections back. */
@injectable()
export class ZeuModelConfigReader {

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    read(): ModelManagerConfig {
        const provider = this.preferences.get<string>(PREF_PROVIDER, 'ollama') || 'ollama';
        const model = this.preferences.get<string>(PREF_MODEL, '') || '';
        const baseUrl = this.preferences.get<string>(PREF_BASE_URL, '') || '';
        const taskModels = this.readTasks();
        const config: ModelManagerConfig = { provider, model, baseUrl };
        if (Object.keys(taskModels).length > 0) {
            config.taskModels = taskModels;
        }
        return config;
    }

    readTasks(): Record<string, string> {
        const raw = this.preferences.get<Record<string, string>>(PREF_TASKS) ?? {};
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw)) {
            if (typeof v === 'string' && v) {
                out[k] = v;
            }
        }
        return out;
    }

    async setProvider(provider: string): Promise<void> {
        await this.preferences.set(PREF_PROVIDER, provider, PreferenceScope.User);
    }

    async setModel(model: string): Promise<void> {
        await this.preferences.set(PREF_MODEL, model, PreferenceScope.User);
    }

    async setBaseUrl(baseUrl: string): Promise<void> {
        await this.preferences.set(PREF_BASE_URL, baseUrl, PreferenceScope.User);
    }

    async setTaskModel(task: string, model: string): Promise<void> {
        const tasks = this.readTasks();
        if (model) {
            tasks[task] = model;
        } else {
            delete tasks[task];
        }
        await this.preferences.set(PREF_TASKS, tasks, PreferenceScope.User);
    }
}
