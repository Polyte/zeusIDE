/**
 * ZeuIDE Dashboard + Model Manager frontend module.
 *
 * Wires: the RPC proxies to the two backend services (the Model Manager proxy
 * carries a local client callback for pull-progress streaming), the two widgets
 * and their view contributions, and the `zeuide.ai.tasks` preference + config
 * reader. No `@zeuide/ai-gateway` import appears anywhere in this module graph —
 * the frontend only ever speaks the RPC protocol.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import {
    FrontendApplicationContribution,
    WidgetFactory,
    bindViewContribution,
    WebSocketConnectionProvider,
} from '@theia/core/lib/browser';
import { PreferenceContribution } from '@theia/core/lib/common/preferences/preference-schema';

import {
    ModelManagerService,
    ZEU_MODEL_MANAGER_SERVICE_PATH,
} from '../common/model-manager-protocol';
import { DashboardService, ZEU_DASHBOARD_SERVICE_PATH } from '../common/dashboard-protocol';
import { ModelManagerClientImpl } from './model-manager-client';
import { ModelManagerWidget, MODEL_MANAGER_WIDGET_ID } from './model-manager-widget';
import { ModelManagerViewContribution } from './model-manager-contribution';
import { DashboardWidget, DASHBOARD_WIDGET_ID } from './dashboard-widget';
import { DashboardViewContribution } from './dashboard-contribution';
import {
    ZeuDashboardPreferenceContribution,
    ZeuModelConfigReader,
} from './dashboard-preferences';

import '../../src/browser/style/dashboard.css';

export default new ContainerModule(bind => {
    // --- Preferences (adds zeuide.ai.tasks; reads zeuide.ai.*) ---
    bind(ZeuDashboardPreferenceContribution).toSelf().inSingletonScope();
    bind(PreferenceContribution).toService(ZeuDashboardPreferenceContribution);
    bind(ZeuModelConfigReader).toSelf().inSingletonScope();

    // --- RPC: Model Manager (with pull-progress client callback) ---
    bind(ModelManagerClientImpl).toSelf().inSingletonScope();
    bind(ModelManagerService)
        .toDynamicValue(ctx => {
            const client = ctx.container.get<ModelManagerClientImpl>(ModelManagerClientImpl);
            return WebSocketConnectionProvider.createProxy<ModelManagerService>(
                ctx.container,
                ZEU_MODEL_MANAGER_SERVICE_PATH,
                client,
            );
        })
        .inSingletonScope();

    // --- RPC: Dashboard (request/response) ---
    bind(DashboardService)
        .toDynamicValue(ctx =>
            WebSocketConnectionProvider.createProxy<DashboardService>(
                ctx.container,
                ZEU_DASHBOARD_SERVICE_PATH,
            )
        )
        .inSingletonScope();

    // --- Model Manager view ---
    bind(ModelManagerWidget).toSelf();
    bind(WidgetFactory)
        .toDynamicValue(ctx => ({
            id: MODEL_MANAGER_WIDGET_ID,
            createWidget: () => ctx.container.get<ModelManagerWidget>(ModelManagerWidget),
        }))
        .inSingletonScope();
    bindViewContribution(bind, ModelManagerViewContribution);
    bind(FrontendApplicationContribution).toService(ModelManagerViewContribution);

    // --- Dashboard view ---
    bind(DashboardWidget).toSelf();
    bind(WidgetFactory)
        .toDynamicValue(ctx => ({
            id: DASHBOARD_WIDGET_ID,
            createWidget: () => ctx.container.get<DashboardWidget>(DashboardWidget),
        }))
        .inSingletonScope();
    bindViewContribution(bind, DashboardViewContribution);
    bind(FrontendApplicationContribution).toService(DashboardViewContribution);
});
