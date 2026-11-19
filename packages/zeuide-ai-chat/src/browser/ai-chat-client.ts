/**
 * Frontend-side RPC client. The backend streams tokens to this object; we fan
 * them out to whichever UI component (chat widget, inline-edit) registered for a
 * given requestId. No gateway/provider code lives here — only plumbing.
 */

import { injectable } from '@theia/core/shared/inversify';
import { ZeuAIClient, ZeuChatResult } from '../common/protocol';

export interface ZeuStreamHandlers {
    onToken(token: string): void;
    onDone(result: ZeuChatResult): void;
    onError(message: string): void;
}

@injectable()
export class ZeuAIClientImpl implements ZeuAIClient {

    protected readonly handlers = new Map<string, ZeuStreamHandlers>();

    /** Register handlers for a requestId. Returns a disposer. */
    register(requestId: string, handlers: ZeuStreamHandlers): () => void {
        this.handlers.set(requestId, handlers);
        return () => this.handlers.delete(requestId);
    }

    onToken(requestId: string, token: string): void {
        this.handlers.get(requestId)?.onToken(token);
    }

    onDone(requestId: string, result: ZeuChatResult): void {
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
