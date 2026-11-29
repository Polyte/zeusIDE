/**
 * Agent Mode preferences. Adds `zeuide.agent.*` on top of the existing
 * `zeuide.ai.*` provider/model schema (declared by zeuide-ai-chat; we only read
 * those values here, and re-declare the handful we need so this extension builds
 * standalone). No API keys are stored here.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { PreferenceContribution, PreferenceSchema } from '@theia/core/lib/common/preferences/preference-schema';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { ZeuAgentConfig, ZeuAgentMode } from '../common/agent-protocol';

export const PREF_PROVIDER = 'zeuide.ai.provider';
export const PREF_MODEL = 'zeuide.ai.model';
export const PREF_BASE_URL = 'zeuide.ai.baseUrl';

// Global security prefs — declared by zeuide-ai-chat's PreferenceContribution.
// We only READ them here (do not re-declare, to avoid a duplicate schema) and
// forward them so the shared security spine reflects them for agent tasks too.
export const PREF_LOCAL_ONLY = 'zeuide.security.localOnly';
export const PREF_SECRET_SCAN = 'zeuide.security.secretScanPolicy';

export const PREF_DEFAULT_MODE = 'zeuide.agent.defaultMode';
export const PREF_MAX_STEPS = 'zeuide.agent.maxSteps';
export const PREF_MAX_TOKENS = 'zeuide.agent.maxTokens';

export const zeuAgentPreferenceSchema: PreferenceSchema = {
    properties: {
        [PREF_DEFAULT_MODE]: {
            type: 'string',
            enum: ['ask', 'plan', 'edit', 'agent'],
            default: 'agent',
            description: 'Default execution mode for new agent tasks. '
                + 'Ask = no tools run; Edit = writes/deletes need approval, commands denied; '
                + 'Agent = full multi-step loop, writes/deletes/commands need approval.',
        },
        [PREF_MAX_STEPS]: {
            type: 'number',
            default: 8,
            minimum: 1,
            maximum: 50,
            description: 'Maximum plan steps an agent task will execute.',
        },
        [PREF_MAX_TOKENS]: {
            type: 'number',
            default: 100000,
            minimum: 1000,
            description: 'Token budget for a whole agent task run.',
        },
    },
};

@injectable()
export class ZeuAgentPreferenceContribution implements PreferenceContribution {
    readonly schema = zeuAgentPreferenceSchema;
}

/** Reads the current Agent Mode config from preferences + the open workspace. */
@injectable()
export class ZeuAgentConfigReader {

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(WorkspaceService)
    protected readonly workspaceService: WorkspaceService;

    read(): ZeuAgentConfig {
        const provider = this.preferences.get<string>(PREF_PROVIDER, 'ollama') || 'ollama';
        const model = this.preferences.get<string>(PREF_MODEL, 'qwen3.5:9b') || 'qwen3.5:9b';
        const baseUrl = this.preferences.get<string>(PREF_BASE_URL, '') || '';
        const defaultMode = (this.preferences.get<string>(PREF_DEFAULT_MODE, 'agent') || 'agent') as ZeuAgentMode;
        const maxSteps = this.preferences.get<number>(PREF_MAX_STEPS, 8) ?? 8;
        const maxTokens = this.preferences.get<number>(PREF_MAX_TOKENS, 100000) ?? 100000;
        // Pass through as-is (may be undefined if the global schema isn't loaded);
        // the backend only overrides the shared spine when a value is provided,
        // so it never clobbers what ai-chat set.
        const localOnly = this.preferences.get<boolean>(PREF_LOCAL_ONLY);
        const secretScanPolicy = this.preferences.get<'off' | 'warn' | 'block'>(PREF_SECRET_SCAN);
        return {
            provider,
            model,
            baseUrl,
            workspaceRoot: this.workspaceRoot(),
            defaultMode,
            maxSteps,
            maxTokens,
            localOnly,
            secretScanPolicy,
        };
    }

    workspaceRoot(): string {
        const roots = this.workspaceService.tryGetRoots();
        return roots.length > 0 ? roots[0].resource.toString() : '';
    }

    get defaultMode(): ZeuAgentMode {
        return (this.preferences.get<string>(PREF_DEFAULT_MODE, 'agent') || 'agent') as ZeuAgentMode;
    }
}
