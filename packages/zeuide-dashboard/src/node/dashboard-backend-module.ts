/**
 * ZeuIDE Dashboard + Model Manager backend (Node) module.
 *
 * Binds the two backend services and exposes each over Theia JSON-RPC:
 *   - {@link ModelManagerServiceImpl} at {@link ZEU_MODEL_MANAGER_SERVICE_PATH}
 *     (streams pull progress to the frontend client callback).
 *   - {@link DashboardServiceImpl} at {@link ZEU_DASHBOARD_SERVICE_PATH}
 *     (request/response; delegates provider/model work to the model manager).
 *
 * The Model Manager is one instance per RPC connection (each frontend gets its
 * own client callback + in-flight pull map). The Dashboard service reuses the
 * same connection's Model Manager instance via the connection-scoped container.
 * All provider traffic, keys, fs and git execution stay in this process.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import {
    ModelManagerService,
    ModelManagerClient,
    ZEU_MODEL_MANAGER_SERVICE_PATH,
} from '../common/model-manager-protocol';
import { DashboardService, ZEU_DASHBOARD_SERVICE_PATH } from '../common/dashboard-protocol';
import { ModelManagerServiceImpl } from './model-manager-service';
import { DashboardServiceImpl } from './dashboard-service';

export default new ContainerModule(bind => {
    // One Model Manager per connection (owns the client callback + pull map).
    bind(ModelManagerServiceImpl).toSelf();
    bind(ModelManagerService).toService(ModelManagerServiceImpl);

    // Dashboard delegates to the Model Manager from the same container.
    bind(DashboardServiceImpl).toSelf();
    bind(DashboardService).toService(DashboardServiceImpl);

    bind(ConnectionHandler)
        .toDynamicValue(ctx =>
            new RpcConnectionHandler<ModelManagerClient>(ZEU_MODEL_MANAGER_SERVICE_PATH, client => {
                const service = ctx.container.get<ModelManagerServiceImpl>(ModelManagerServiceImpl);
                service.setClient(client);
                client.onDidCloseConnection(() => service.dispose());
                return service;
            })
        )
        .inSingletonScope();

    bind(ConnectionHandler)
        .toDynamicValue(ctx =>
            new RpcConnectionHandler(ZEU_DASHBOARD_SERVICE_PATH, () =>
                ctx.container.get<DashboardServiceImpl>(DashboardServiceImpl)
            )
        )
        .inSingletonScope();
});
