/**
 * AI inline (ghost-text) completion. Registers a Monaco InlineCompletionsProvider
 * that asks the backend gateway (task `completion`) for a continuation at the
 * cursor and renders it as ghost text. Gated behind `zeuide.ai.completion.enabled`
 * (default off) so it never spams the model unless the user opts in. Requests are
 * debounced and superseded ones are cancelled via the Monaco CancellationToken.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { DisposableCollection } from '@theia/core/lib/common';
import * as monaco from '@theia/monaco-editor-core';
import { ZeuAIService } from '../../common/protocol';
import { ZeuAIConfigReader } from '../ai-chat-preferences';

const MAX_PREFIX = 2000;
const MAX_SUFFIX = 500;
const DEBOUNCE_MS = 350;

@injectable()
export class AICompletionContribution implements FrontendApplicationContribution {

    @inject(ZeuAIService)
    protected readonly aiService: ZeuAIService;

    @inject(ZeuAIConfigReader)
    protected readonly configReader: ZeuAIConfigReader;

    protected readonly toDispose = new DisposableCollection();
    protected pendingTimer: ReturnType<typeof setTimeout> | undefined;

    onStart(): void {
        const provider: monaco.languages.InlineCompletionsProvider = {
            provideInlineCompletions: (model, position, _context, token) =>
                this.provide(model, position, token),
            disposeInlineCompletions: () => { /* no cached state to release */ }
        };

        const registration = monaco.languages.registerInlineCompletionsProvider({ pattern: '**' }, provider);
        this.toDispose.push(registration);
    }

    onStop(): void {
        if (this.pendingTimer) {
            clearTimeout(this.pendingTimer);
        }
        this.toDispose.dispose();
    }

    protected async provide(
        model: monaco.editor.ITextModel,
        position: monaco.Position,
        token: monaco.CancellationToken
    ): Promise<monaco.languages.InlineCompletions | undefined> {
        if (!this.configReader.completionEnabled) {
            return undefined;
        }

        // Debounce: wait out rapid typing; bail if superseded/cancelled.
        await this.debounce();
        if (token.isCancellationRequested) {
            return undefined;
        }

        const prefixFull = model.getValueInRange(new monaco.Range(1, 1, position.lineNumber, position.column));
        const lastLine = model.getLineCount();
        const lastCol = model.getLineMaxColumn(lastLine);
        const suffixFull = model.getValueInRange(
            new monaco.Range(position.lineNumber, position.column, lastLine, lastCol)
        );
        const prefix = prefixFull.length > MAX_PREFIX ? prefixFull.slice(prefixFull.length - MAX_PREFIX) : prefixFull;
        const suffix = suffixFull.length > MAX_SUFFIX ? suffixFull.slice(0, MAX_SUFFIX) : suffixFull;

        if (prefix.trim().length === 0) {
            return undefined;
        }

        let text: string;
        try {
            text = await this.aiService.complete({
                prefix,
                suffix,
                languageId: model.getLanguageId()
            });
        } catch {
            return undefined;
        }

        if (token.isCancellationRequested || !text || text.trim().length === 0) {
            return undefined;
        }

        const range = new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column);
        return {
            items: [{ insertText: text, range }]
        };
    }

    protected debounce(): Promise<void> {
        if (this.pendingTimer) {
            clearTimeout(this.pendingTimer);
            this.pendingTimer = undefined;
        }
        return new Promise(resolve => {
            this.pendingTimer = setTimeout(() => {
                this.pendingTimer = undefined;
                resolve();
            }, DEBOUNCE_MS);
        });
    }
}
