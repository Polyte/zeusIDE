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
import { PREF_CODE_MODEL, PREF_MODEL } from './ai-chat-preferences';

@injectable()
export class ZeuAIConfigurer implements FrontendApplicationContribution {

    @inject(ZeuAIService)
    protected readonly aiService: ZeuAIService;

    @inject(ZeuAIConfigReader)
    protected readonly configReader: ZeuAIConfigReader;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    async onStart(): Promise<void> {
        // Previous installations may have saved Dolphin in user preferences.
        // Migrate it so chat, coding tasks, and Agent Mode use Qwen3.5.
        const savedChatModel = this.preferences.get<string>(PREF_MODEL, '');
        const savedCodeModel = this.preferences.get<string>(PREF_CODE_MODEL, '');
        if (/dolphin/i.test(savedChatModel)) {
            await this.preferences.updateValue(PREF_MODEL, 'qwen3.5:9b');
        }
        if (/dolphin/i.test(savedCodeModel)) {
            await this.preferences.updateValue(PREF_CODE_MODEL, 'qwen3.5:9b');
        }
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
