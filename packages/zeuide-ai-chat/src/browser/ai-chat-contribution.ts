/**
 * View contribution for the ZeuIDE AI chat panel: registers the view in the
 * right side panel with an activity-bar icon, an "Open AI Chat" command, a View
 * menu item and a keybinding (Ctrl+Alt+I / Cmd+Alt+I).
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { SidePanelItemVisibility } from '@theia/core/lib/browser/shell/side-panel-item-visibility';
import { Command, CommandRegistry } from '@theia/core/lib/common';
import { ConfirmDialog, QuickInputService } from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common/message-service';
import { EditorManager } from '@theia/editor/lib/browser';
import { FrontendApplicationContribution, FrontendApplication } from '@theia/core/lib/browser';
import { AIChatWidget, AI_CHAT_WIDGET_ID } from './ai-chat-widget';
import { ZeuAIService } from '../common/protocol';

export const OpenAIChatCommand: Command = {
    id: 'zeuide.ai.chat.toggle',
    label: 'AI: Toggle Chat Panel'
};

export const GrantConsentCommand: Command = {
    id: 'zeuide.security.grantConsent',
    label: 'AI Security: Grant Cloud Egress Consent…'
};

export const RevokeConsentCommand: Command = {
    id: 'zeuide.security.revokeConsent',
    label: 'AI Security: Revoke Cloud Egress Consent…'
};

export const ShowSecurityStatusCommand: Command = {
    id: 'zeuide.security.showStatus',
    label: 'AI Security: Show Status (local-only / consents)'
};

export const CheckSecretsCommand: Command = {
    id: 'zeuide.security.checkSecrets',
    label: 'AI Security: Check Active Editor for Exposed Secrets'
};

@injectable()
export class AIChatViewContribution
    extends AbstractViewContribution<AIChatWidget>
    implements FrontendApplicationContribution {

    @inject(ZeuAIService)
    protected readonly aiService: ZeuAIService;

    @inject(QuickInputService)
    protected readonly quickInput: QuickInputService;

    @inject(MessageService)
    protected readonly messages: MessageService;

    @inject(EditorManager)
    protected readonly editorManager: EditorManager;

    @inject(SidePanelItemVisibility)
    protected readonly sidePanelVisibility: SidePanelItemVisibility;

    constructor() {
        super({
            widgetId: AI_CHAT_WIDGET_ID,
            widgetName: 'AI Chat',
            defaultWidgetOptions: { area: 'right', rank: 100 },
            toggleCommandId: OpenAIChatCommand.id,
            toggleKeybinding: 'ctrlcmd+alt+i'
        });
    }

    async onDidInitializeLayout(app: FrontendApplication): Promise<void> {
        const widget = await this.widget;
        if (app.shell.getAreaFor(widget) !== 'right') {
            await app.shell.addWidget(widget, this.defaultViewOptions);
        }
        await this.sidePanelVisibility.ready;
        this.sidePanelVisibility.setHidden(this.viewId, false);
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(GrantConsentCommand, { execute: (providerId?: string, workspace?: string) => this.grantConsent(providerId, workspace) });
        commands.registerCommand(RevokeConsentCommand, { execute: () => this.revokeConsent() });
        commands.registerCommand(ShowSecurityStatusCommand, { execute: () => this.showStatus() });
        commands.registerCommand(CheckSecretsCommand, { execute: () => this.checkSecrets() });
    }

    /** Prompt for a cloud provider id and record the user's egress consent. */
    protected async grantConsent(provider?: string, workspace?: string): Promise<void> {
        const providerId = (provider ?? await this.quickInput.input({
            prompt: 'Cloud provider to allow (e.g. gemini, openrouter, groq, github, hf). This is your explicit permission to send data to it.',
            placeHolder: 'provider id'
        }))?.trim();
        if (!providerId) {
            return;
        }
        if (provider && !await new ConfirmDialog({
            title: 'Allow cloud model access?',
            msg: `Allow “${providerId}” to receive prompts and workspace context for ${workspace ?? 'all workspaces'}?`,
            ok: 'Allow',
        }).open()) {
            return;
        }
        await this.aiService.grantConsent(providerId, workspace);
        this.messages.info(`Consent recorded for “${providerId}”. Run the task again when ready.`);
    }

    protected async revokeConsent(): Promise<void> {
        const status = await this.aiService.getSecurityStatus();
        if (status.consents.length === 0) {
            this.messages.info('No cloud egress consents are currently granted.');
            return;
        }
        const pick = await this.quickInput.showQuickPick(
            status.consents.map(c => ({
                label: c.providerId,
                description: c.workspace ? `workspace: ${c.workspace}` : 'global',
                workspace: c.workspace,
            })),
            { placeholder: 'Revoke consent for which provider?' }
        );
        if (!pick) {
            return;
        }
        await this.aiService.revokeConsent(pick.label, pick.workspace);
        this.messages.info(`Cloud egress consent revoked for "${pick.label}".`);
    }

    protected async showStatus(): Promise<void> {
        const s = await this.aiService.getSecurityStatus();
        const consents = s.consents.length
            ? s.consents.map(c => `${c.providerId}${c.workspace ? ` (${c.workspace})` : ''}`).join(', ')
            : 'none';
        this.messages.info(
            `ZeuIDE AI security — local-only: ${s.localOnly ? 'ON' : 'off'}; ` +
            `secret-scan: ${s.secretScanPolicy}; cloud consents: ${consents}.`
        );
    }

    /** Scan the active editor's text for exposed secrets (redacted findings). */
    protected async checkSecrets(): Promise<void> {
        const editor = this.editorManager.currentEditor;
        const text = editor?.editor.document.getText();
        if (!text) {
            this.messages.info('No active editor text to scan.');
            return;
        }
        const findings = await this.aiService.scanForSecrets(text);
        if (findings.length === 0) {
            this.messages.info('No secrets detected in the active editor.');
            return;
        }
        const summary = findings
            .slice(0, 10)
            .map(f => `line ${f.line}: ${f.kind} (${f.severity}) ${f.redacted}`)
            .join('\n');
        this.messages.warn(`${findings.length} potential secret(s) detected:\n${summary}`);
    }
}
