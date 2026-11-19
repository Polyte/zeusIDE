/**
 * Inline edit (Ctrl+K). Takes the editor selection (or current line), asks the
 * user for an instruction, streams a rewrite from the gateway (task `codegen`),
 * and applies it as a Monaco edit after an explicit Apply/Discard confirmation.
 * Nothing is changed silently; Apply is undoable via normal editor undo.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import {
    CommandContribution,
    CommandRegistry,
    Command,
    MessageService
} from '@theia/core/lib/common';
import { KeybindingContribution, KeybindingRegistry } from '@theia/core/lib/browser';
import { QuickInputService } from '@theia/core/lib/browser';
import { EditorManager } from '@theia/editor/lib/browser';
import { Range, Position } from '@theia/core/shared/vscode-languageserver-protocol';
import { ZeuAIService, ZeuChatMessage } from '../common/protocol';

export const InlineEditCommand: Command = {
    id: 'zeuide.ai.inlineEdit',
    label: 'AI: Inline Edit (Ctrl+K)'
};

@injectable()
export class InlineEditContribution implements CommandContribution, KeybindingContribution {

    @inject(EditorManager)
    protected readonly editorManager: EditorManager;

    @inject(QuickInputService)
    protected readonly quickInput: QuickInputService;

    @inject(MessageService)
    protected readonly messageService: MessageService;

    @inject(ZeuAIService)
    protected readonly aiService: ZeuAIService;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(InlineEditCommand, {
            isEnabled: () => !!this.editorManager.currentEditor,
            execute: () => this.run()
        });
    }

    registerKeybindings(keybindings: KeybindingRegistry): void {
        keybindings.registerKeybinding({
            command: InlineEditCommand.id,
            keybinding: 'ctrlcmd+k',
            when: 'editorTextFocus'
        });
    }

    protected async run(): Promise<void> {
        const widget = this.editorManager.currentEditor;
        const editor = widget?.editor;
        if (!editor) {
            this.messageService.warn('Inline edit: no active editor.');
            return;
        }

        // Resolve the target range: the selection, or the whole current line.
        let range: Range = editor.selection;
        const isEmpty = range.start.line === range.end.line && range.start.character === range.end.character;
        if (isEmpty) {
            const line = range.start.line;
            const lineContent = editor.document.getLineContent(line + 1);
            range = Range.create(Position.create(line, 0), Position.create(line, lineContent.length));
        }
        const original = editor.document.getText(range);
        const languageId = editor.document.languageId;

        const instruction = await this.quickInput.input({
            title: 'ZeuIDE Inline Edit',
            prompt: 'Describe the change to apply to the selected code',
            placeHolder: 'e.g. add JSDoc, convert to async/await, fix the bug…'
        });
        if (instruction === undefined || instruction.trim() === '') {
            return;
        }

        const messages: ZeuChatMessage[] = [
            {
                role: 'system',
                content:
                    'You are a precise code-editing engine. Rewrite the given code according to the user instruction. '
                    + 'Output ONLY the replacement code — no markdown fences, no commentary. Preserve surrounding style and indentation.'
            },
            {
                role: 'user',
                content:
                    `Language: ${languageId}\nInstruction: ${instruction}\n\n`
                    + `Code to rewrite:\n${original}`
            }
        ];

        const requestId = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const progress = await this.messageService.showProgress(
            { text: 'ZeuIDE: generating edit…' },
            () => void this.aiService.cancel(requestId)
        );
        let result;
        try {
            result = await this.aiService.chat(requestId, { task: 'codegen', messages, temperature: 0.1 });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.messageService.error(`Inline edit failed: ${message}`);
            return;
        } finally {
            progress.cancel();
        }

        const proposed = this.stripFences(result?.text ?? '').trimEnd();
        if (!proposed) {
            this.messageService.warn('Inline edit: the model returned no replacement.');
            return;
        }

        const preview = proposed.length > 300 ? `${proposed.slice(0, 300)}…` : proposed;
        const choice = await this.messageService.info(
            `Apply this edit?\n\n${preview}`,
            'Apply',
            'Discard'
        );
        if (choice !== 'Apply') {
            return;
        }

        const applied = editor.executeEdits([{ range, newText: proposed }]);
        if (applied) {
            editor.focus();
        } else {
            this.messageService.warn('Inline edit could not be applied to the editor.');
        }
    }

    protected stripFences(raw: string): string {
        const fence = raw.match(/^```[a-zA-Z0-9]*\n([\s\S]*?)```\s*$/);
        if (fence) {
            return fence[1];
        }
        return raw.replace(/^```[a-zA-Z0-9]*\n?/, '').replace(/```\s*$/, '');
    }
}
