/**
 * Pushes the preference- and workspace-derived Agent Mode config to the backend
 * on startup, whenever a `zeuide.ai.*` / `zeuide.agent.*` preference changes, and
 * whenever the workspace roots change (so file ops stay rooted correctly). Only
 * non-secret fields are sent.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { PreferenceService, PreferenceChange } from '@theia/core/lib/common/preferences/preference-service';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { ZeuAgentService } from '../common/agent-protocol';
import { ZeuAgentConfigReader } from './agent-mode-preferences';

@injectable()
export class ZeuAgentConfigurer implements FrontendApplicationContribution {

    @inject(ZeuAgentService)
    protected readonly agentService: ZeuAgentService;

    @inject(ZeuAgentConfigReader)
    protected readonly configReader: ZeuAgentConfigReader;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(WorkspaceService)
    protected readonly workspaceService: WorkspaceService;

    async onStart(): Promise<void> {
        await this.push();
        this.preferences.onPreferenceChanged((e: PreferenceChange) => {
            if (e.preferenceName.startsWith('zeuide.ai.') || e.preferenceName.startsWith('zeuide.agent.') || e.preferenceName.startsWith('zeuide.security.')) {
                void this.push();
            }
        });
        this.workspaceService.onWorkspaceChanged(() => void this.push());
    }

    protected async push(): Promise<void> {
        try {
            await this.agentService.configure(this.configReader.read());
        } catch {
            /* backend may not be ready yet; next change will retry */
        }
    }
}
