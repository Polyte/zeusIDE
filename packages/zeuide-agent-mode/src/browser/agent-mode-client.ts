/**
 * Frontend-side RPC client for Agent Mode. The backend streams events and
 * approval requests to this object; we fan them out to the active widget by
 * taskId. No engine/provider code lives here — only plumbing.
 */

import { injectable } from '@theia/core/shared/inversify';
import {
    ZeuAgentClient,
    ZeuAgentEvent,
    ZeuAgentRunResult,
    ZeuPendingAction,
} from '../common/agent-protocol';

export interface ZeuAgentHandlers {
    onEvent(event: ZeuAgentEvent): void;
    onApprovalRequest(actionId: string, action: ZeuPendingAction): void;
    onDone(result: ZeuAgentRunResult): void;
    onError(message: string): void;
}

@injectable()
export class ZeuAgentClientImpl implements ZeuAgentClient {

    protected readonly handlers = new Map<string, ZeuAgentHandlers>();

    register(taskId: string, handlers: ZeuAgentHandlers): () => void {
        this.handlers.set(taskId, handlers);
        return () => this.handlers.delete(taskId);
    }

    onEvent(taskId: string, event: ZeuAgentEvent): void {
        this.handlers.get(taskId)?.onEvent(event);
    }

    onApprovalRequest(taskId: string, actionId: string, action: ZeuPendingAction): void {
        this.handlers.get(taskId)?.onApprovalRequest(actionId, action);
    }

    onDone(taskId: string, result: ZeuAgentRunResult): void {
        this.handlers.get(taskId)?.onDone(result);
    }

    onError(taskId: string, message: string): void {
        this.handlers.get(taskId)?.onError(message);
    }
}
