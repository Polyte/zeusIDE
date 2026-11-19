/**
 * ZeuIDE AI-tools backend (Node) module.
 *
 * Binds the shared gateway holder + workspace index store (singletons) and the
 * two per-connection RPC services (index + tools), each exposed over Theia
 * JSON-RPC with the frontend's client proxy registered for streaming. All
 * provider traffic, embeddings and API keys stay in this process.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import {
    IndexService,
    IndexClient,
    ToolsService,
    ToolsClient,
    ZEU_INDEX_SERVICE_PATH,
    ZEU_TOOLS_SERVICE_PATH
} from '../common/protocol';
import { ZeuToolsGateway } from './zeu-tools-gateway';
import { WorkspaceIndexStore } from './workspace-index-store';
import { IndexServiceImpl } from './index-service';
import { ToolsServiceImpl } from './tools-service';

export default new ContainerModule(bind => {
    // Shared singletons: one gateway + one index store for the whole backend.
    bind(ZeuToolsGateway).toSelf().inSingletonScope();
    bind(WorkspaceIndexStore).toSelf().inSingletonScope();

    // Per-connection services (new instance per RPC connection so each frontend
    // gets its own client callback + in-flight maps).
    bind(IndexServiceImpl).toSelf();
    bind(IndexService).toService(IndexServiceImpl);
    bind(ToolsServiceImpl).toSelf();
    bind(ToolsService).toService(ToolsServiceImpl);

    bind(ConnectionHandler)
        .toDynamicValue(ctx =>
            new RpcConnectionHandler<IndexClient>(ZEU_INDEX_SERVICE_PATH, client => {
                const service = ctx.container.get<IndexServiceImpl>(IndexServiceImpl);
                service.setClient(client);
                client.onDidCloseConnection(() => service.dispose());
                return service;
            })
        )
        .inSingletonScope();

    bind(ConnectionHandler)
        .toDynamicValue(ctx =>
            new RpcConnectionHandler<ToolsClient>(ZEU_TOOLS_SERVICE_PATH, client => {
                const service = ctx.container.get<ToolsServiceImpl>(ToolsServiceImpl);
                service.setClient(client);
                client.onDidCloseConnection(() => service.dispose());
                return service;
            })
        )
        .inSingletonScope();
});
