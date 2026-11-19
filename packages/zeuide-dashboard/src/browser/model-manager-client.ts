/**
 * Frontend-side RPC client for the Model Manager. The backend streams model-pull
 * progress to this object; we fan each tick out to whichever UI component
 * registered for a given requestId (mirrors Phase 4's ZeuAIClientImpl). No
 * gateway/provider code lives here — only plumbing.
 */

import { injectable } from '@theia/core/shared/inversify';
import { ModelManagerClient, PullProgress } from '../common/model-manager-protocol';

@injectable()
export class ModelManagerClientImpl implements ModelManagerClient {

    protected readonly handlers = new Map<string, (p: PullProgress) => void>();

    /** Register a progress handler for a requestId. Returns a disposer. */
    register(requestId: string, onProgress: (p: PullProgress) => void): () => void {
        this.handlers.set(requestId, onProgress);
        return () => this.handlers.delete(requestId);
    }

    onPullProgress(requestId: string, progress: PullProgress): void {
        this.handlers.get(requestId)?.(progress);
    }
}
