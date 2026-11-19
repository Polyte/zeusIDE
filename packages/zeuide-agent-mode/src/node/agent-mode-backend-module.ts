/**
 * ZeuIDE Agent Mode backend (Node) module.
 *
 * Binds {@link ZeuAgentModeServiceImpl} and exposes it over Theia JSON-RPC at
 * {@link ZEU_AGENT_SERVICE_PATH}. One service instance per RPC connection, so
 * each frontend gets its own client callback, task sessions and approval map.
 * All engine/provider traffic, keys, filesystem and command execution stay in
 * this process.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import { ZeuAgentService, ZeuAgentClient, ZEU_AGENT_SERVICE_PATH } from '../common/agent-protocol';
import { ZeuAgentModeServiceImpl } from './agent-mode-service';

export default new ContainerModule(bind => {
    bind(ZeuAgentModeServiceImpl).toSelf();
    bind(ZeuAgentService).toService(ZeuAgentModeServiceImpl);

    bind(ConnectionHandler)
        .toDynamicValue(ctx =>
            new RpcConnectionHandler<ZeuAgentClient>(ZEU_AGENT_SERVICE_PATH, client => {
                const service = ctx.container.get<ZeuAgentModeServiceImpl>(ZeuAgentModeServiceImpl);
                service.setClient(client);
                client.onDidCloseConnection(() => service.dispose());
                return service;
            }),
        )
        .inSingletonScope();
});
