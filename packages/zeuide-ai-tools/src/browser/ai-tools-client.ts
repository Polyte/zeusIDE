/**
 * Frontend-side RPC client callbacks. The backend streams index progress and
 * tool tokens to these objects; we fan them out to whichever UI component
 * (search widget, tools contribution) registered for a given requestId. No
 * gateway/indexer/tools-core code lives here — only plumbing.
 */

import { injectable } from '@theia/core/shared/inversify';
import {
    IndexClient,
    ToolsClient,
    IndexProgressEvent,
    ToolResult
} from '../common/protocol';

@injectable()
export class IndexClientImpl implements IndexClient {
    protected readonly handlers = new Map<string, (e: IndexProgressEvent) => void>();

    register(requestId: string, onProgress: (e: IndexProgressEvent) => void): () => void {
        this.handlers.set(requestId, onProgress);
        return () => this.handlers.delete(requestId);
    }

    onProgress(requestId: string, event: IndexProgressEvent): void {
        this.handlers.get(requestId)?.(event);
    }
}

export interface ToolStreamHandlers {
    onToken(token: string): void;
    onDone(result: ToolResult): void;
    onError(message: string): void;
}

@injectable()
export class ToolsClientImpl implements ToolsClient {
    protected readonly handlers = new Map<string, ToolStreamHandlers>();

    register(requestId: string, handlers: ToolStreamHandlers): () => void {
        this.handlers.set(requestId, handlers);
        return () => this.handlers.delete(requestId);
    }

    onToken(requestId: string, token: string): void {
        this.handlers.get(requestId)?.onToken(token);
    }

    onDone(requestId: string, result: ToolResult): void {
        const h = this.handlers.get(requestId);
        if (h) {
            this.handlers.delete(requestId);
            h.onDone(result);
        }
    }

    onError(requestId: string, message: string): void {
        const h = this.handlers.get(requestId);
        if (h) {
            this.handlers.delete(requestId);
            h.onError(message);
        }
    }
}
