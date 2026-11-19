/**
 * ZeuIDE AI chat backend (Node) module.
 *
 * Binds the {@link ZeuAIServiceImpl} and exposes it over Theia JSON-RPC at
 * {@link ZEU_AI_SERVICE_PATH}. The connection handler hands us the frontend's
 * client proxy, which we register on the (per-connection) service instance so we
 * can stream tokens back. All provider traffic and keys stay in this process.
 */

import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import { ZeuAIService, ZeuAIClient, ZEU_AI_SERVICE_PATH } from '../common/protocol';
import { ZeuAIServiceImpl } from './zeu-ai-service';

export default new ContainerModule(bind => {
    // One service instance per RPC connection so each frontend gets its own
    // client callback + in-flight request map.
    bind(ZeuAIServiceImpl).toSelf();
    bind(ZeuAIService).toService(ZeuAIServiceImpl);

    bind(ConnectionHandler)
        .toDynamicValue(ctx =>
            new RpcConnectionHandler<ZeuAIClient>(ZEU_AI_SERVICE_PATH, client => {
                const service = ctx.container.get<ZeuAIServiceImpl>(ZeuAIServiceImpl);
                service.setClient(client);
                client.onDidCloseConnection(() => service.dispose());
                return service;
            })
        )
        .inSingletonScope();
});
