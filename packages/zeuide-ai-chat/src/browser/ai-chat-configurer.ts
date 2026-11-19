/**
 * Pushes the preference-derived AI config to the backend on startup and whenever
 * a `zeuide.ai.*` preference changes, so the backend's Gateway always reflects
 * the user's provider/model/baseUrl choices. Only non-secret fields are sent.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { PreferenceChange } from '@theia/core/lib/common/preferences/preference-service';
import { ZeuAIService } from '../common/protocol';
import { ZeuAIConfigReader } from './ai-chat-preferences';

@injectable()
export class ZeuAIConfigurer implements FrontendApplicationContribution {

    @inject(ZeuAIService)
    protected readonly aiService: ZeuAIService;

    @inject(ZeuAIConfigReader)
    protected readonly configReader: ZeuAIConfigReader;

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
        try {
            await this.aiService.configure(this.configReader.read());
        } catch {
            /* backend may not be ready yet; next change will retry */
        }
    }
}
