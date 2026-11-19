/**
 * ZeuIDE AI-tools frontend module.
 *
 * Wires the RPC proxies to the backend index + tools services (each with a
 * local client callback for streaming), the Semantic Search view + its
 * contribution, the editor tool commands/menus, the `zeuide.ai.embedModel`
 * preference and the startup configurer. No `@zeuide/ai-gateway`,
 * `@zeuide/indexer` or `@zeuide/tools-core` import appears in this module graph —
 * the frontend only ever speaks the RPC protocol.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import {
    FrontendApplicationContribution,
    WidgetFactory,
    bindViewContribution,
    WebSocketConnectionProvider
} from '@theia/core/lib/browser';
import { CommandContribution, MenuContribution } from '@theia/core/lib/common';
import { PreferenceContribution } from '@theia/core/lib/common/preferences/preference-schema';

import {
    IndexService,
    ToolsService,
    ZEU_INDEX_SERVICE_PATH,
    ZEU_TOOLS_SERVICE_PATH
} from '../common/protocol';
import { IndexClientImpl, ToolsClientImpl } from './ai-tools-client';
import { SemanticSearchWidget, SEARCH_WIDGET_ID } from './search-widget';
import { SemanticSearchViewContribution } from './search-contribution';
import { AIToolsContribution } from './tools-contribution';
import {
    ZeuAIToolsPreferenceContribution,
    ZeuAIToolsConfigReader,
    ZeuAIToolsConfigurer
} from './ai-tools-config';

import '../../src/browser/style/ai-tools.css';

export default new ContainerModule(bind => {
    // --- Preferences (only the embed-model key; the rest come from ai-chat) ---
    bind(ZeuAIToolsPreferenceContribution).toSelf().inSingletonScope();
    bind(PreferenceContribution).toService(ZeuAIToolsPreferenceContribution);
    bind(ZeuAIToolsConfigReader).toSelf().inSingletonScope();

    // --- RPC client callbacks ---
    bind(IndexClientImpl).toSelf().inSingletonScope();
    bind(ToolsClientImpl).toSelf().inSingletonScope();

    // --- RPC service proxies to the backend ---
    bind(IndexService)
        .toDynamicValue(ctx => {
            const client = ctx.container.get<IndexClientImpl>(IndexClientImpl);
            return WebSocketConnectionProvider.createProxy<IndexService>(
                ctx.container,
                ZEU_INDEX_SERVICE_PATH,
                client
            );
        })
        .inSingletonScope();
    bind(ToolsService)
        .toDynamicValue(ctx => {
            const client = ctx.container.get<ToolsClientImpl>(ToolsClientImpl);
            return WebSocketConnectionProvider.createProxy<ToolsService>(
                ctx.container,
                ZEU_TOOLS_SERVICE_PATH,
                client
            );
        })
        .inSingletonScope();

    // --- Startup: push preference-derived config to both backend services ---
    bind(ZeuAIToolsConfigurer).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(ZeuAIToolsConfigurer);

    // --- Semantic Search view ---
    bind(SemanticSearchWidget).toSelf();
    bind(WidgetFactory)
        .toDynamicValue(ctx => ({
            id: SEARCH_WIDGET_ID,
            createWidget: () => ctx.container.get<SemanticSearchWidget>(SemanticSearchWidget)
        }))
        .inSingletonScope();
    bindViewContribution(bind, SemanticSearchViewContribution);
    bind(FrontendApplicationContribution).toService(SemanticSearchViewContribution);

    // --- Editor tool commands + menus ---
    bind(AIToolsContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(AIToolsContribution);
    bind(MenuContribution).toService(AIToolsContribution);
});
