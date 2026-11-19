/**
 * ZeuIDE Agent Mode frontend module.
 *
 * Wires: the RPC proxy to the backend Agent Mode service (with a local client
 * callback for streaming events + approval round-trips), the Agent Mode view +
 * its contribution, the `zeuide.agent.*` preferences and the startup configurer.
 * No `@zeuide/agents-core` or `@zeuide/ai-gateway` import appears anywhere in
 * this module graph — the frontend only ever speaks the RPC protocol.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import {
    FrontendApplicationContribution,
    WidgetFactory,
    bindViewContribution,
    WebSocketConnectionProvider,
} from '@theia/core/lib/browser';
import { PreferenceContribution } from '@theia/core/lib/common/preferences/preference-schema';

import { ZeuAgentService, ZEU_AGENT_SERVICE_PATH } from '../common/agent-protocol';
import { ZeuAgentClientImpl } from './agent-mode-client';
import { AgentModeWidget, AGENT_MODE_WIDGET_ID } from './agent-mode-widget';
import { AgentModeViewContribution } from './agent-mode-contribution';
import { ZeuAgentPreferenceContribution, ZeuAgentConfigReader } from './agent-mode-preferences';
import { ZeuAgentConfigurer } from './agent-mode-configurer';

import '../../src/browser/style/agent-mode.css';

export default new ContainerModule(bind => {
    // --- Preferences ---
    bind(ZeuAgentPreferenceContribution).toSelf().inSingletonScope();
    bind(PreferenceContribution).toService(ZeuAgentPreferenceContribution);
    bind(ZeuAgentConfigReader).toSelf().inSingletonScope();

    // --- RPC: client callback + service proxy to the backend ---
    bind(ZeuAgentClientImpl).toSelf().inSingletonScope();
    bind(ZeuAgentService)
        .toDynamicValue(ctx => {
            const client = ctx.container.get<ZeuAgentClientImpl>(ZeuAgentClientImpl);
            return WebSocketConnectionProvider.createProxy<ZeuAgentService>(
                ctx.container,
                ZEU_AGENT_SERVICE_PATH,
                client,
            );
        })
        .inSingletonScope();

    // --- Startup: push preference-derived config to the backend ---
    bind(ZeuAgentConfigurer).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(ZeuAgentConfigurer);

    // --- Agent Mode view ---
    bind(AgentModeWidget).toSelf();
    bind(WidgetFactory)
        .toDynamicValue(ctx => ({
            id: AGENT_MODE_WIDGET_ID,
            createWidget: () => ctx.container.get<AgentModeWidget>(AgentModeWidget),
        }))
        .inSingletonScope();
    bindViewContribution(bind, AgentModeViewContribution);
    bind(FrontendApplicationContribution).toService(AgentModeViewContribution);
});
