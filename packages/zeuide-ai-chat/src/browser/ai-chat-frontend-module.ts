/**
 * ZeuIDE AI chat frontend module.
 *
 * Wires: the RPC proxy to the backend AI service (with a local client callback
 * for streaming), the chat view + its contribution, the inline-edit (Ctrl+K)
 * command, the inline-completion provider, the `zeuide.ai.*` preferences and the
 * startup configurer. No `@zeuide/ai-gateway` import appears anywhere in this
 * module graph — the frontend only ever speaks the RPC protocol.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import {
    FrontendApplicationContribution,
    WidgetFactory,
    bindViewContribution,
    WebSocketConnectionProvider
} from '@theia/core/lib/browser';
import { CommandContribution } from '@theia/core/lib/common';
import { KeybindingContribution } from '@theia/core/lib/browser/keybinding';
import { PreferenceContribution } from '@theia/core/lib/common/preferences/preference-schema';

import { ZeuAIService, ZEU_AI_SERVICE_PATH } from '../common/protocol';
import { ZeuAIClientImpl } from './ai-chat-client';
import { AIChatWidget, AI_CHAT_WIDGET_ID } from './ai-chat-widget';
import { AIChatViewContribution } from './ai-chat-contribution';
import { InlineEditContribution } from './inline-edit-contribution';
import { AICompletionContribution } from './completion/ai-completion-contribution';
import {
    ZeuAIPreferenceContribution,
    ZeuAIConfigReader
} from './ai-chat-preferences';
import { ZeuAIConfigurer } from './ai-chat-configurer';

import '../../src/browser/style/ai-chat.css';

export default new ContainerModule(bind => {
    // --- Preferences ---
    bind(ZeuAIPreferenceContribution).toSelf().inSingletonScope();
    bind(PreferenceContribution).toService(ZeuAIPreferenceContribution);
    bind(ZeuAIConfigReader).toSelf().inSingletonScope();

    // --- RPC: client callback + service proxy to the backend ---
    bind(ZeuAIClientImpl).toSelf().inSingletonScope();
    bind(ZeuAIService)
        .toDynamicValue(ctx => {
            const client = ctx.container.get<ZeuAIClientImpl>(ZeuAIClientImpl);
            return WebSocketConnectionProvider.createProxy<ZeuAIService>(
                ctx.container,
                ZEU_AI_SERVICE_PATH,
                client
            );
        })
        .inSingletonScope();

    // --- Startup: push preference-derived config to the backend ---
    bind(ZeuAIConfigurer).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(ZeuAIConfigurer);

    // --- Chat view ---
    bind(AIChatWidget).toSelf();
    bind(WidgetFactory)
        .toDynamicValue(ctx => ({
            id: AI_CHAT_WIDGET_ID,
            createWidget: () => ctx.container.get<AIChatWidget>(AIChatWidget)
        }))
        .inSingletonScope();
    bindViewContribution(bind, AIChatViewContribution);
    bind(FrontendApplicationContribution).toService(AIChatViewContribution);

    // --- Inline edit (Ctrl+K) ---
    bind(InlineEditContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(InlineEditContribution);
    bind(KeybindingContribution).toService(InlineEditContribution);

    // --- Inline completion provider ---
    bind(AICompletionContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(AICompletionContribution);
});
