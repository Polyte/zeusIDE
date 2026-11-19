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
import { enableSharedSecurityPersistence } from '@zeuide/security/node';
import { ZeuAIService, ZeuAIClient, ZEU_AI_SERVICE_PATH } from '../common/protocol';
import { ZeuAIServiceImpl } from './zeu-ai-service';

// Attach disk-backed persistence to the PROCESS-SHARED security spine ONCE at
// backend startup, so cloud-egress consent + the audit log survive restarts
// (loaded from ~/.zeuide/). The call is idempotent — agent-mode / ai-tools share
// the same spine, so wiring it here covers all three. Backend-only import
// (`@zeuide/security/node`), so no filesystem code reaches the frontend bundle.
// Wrapped: a read-only / unwritable home must not take the backend down.
try {
    const dir = enableSharedSecurityPersistence();
    // eslint-disable-next-line no-console
    console.log(`[zeuide-ai] security persistence enabled at ${dir}`);
} catch (err) {
    // eslint-disable-next-line no-console
    console.error('[zeuide-ai] security persistence disabled (in-memory only):', err);
}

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
