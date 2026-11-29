import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets';
import { CommandRegistry, MessageService } from '@theia/core/lib/common';
import { ConfirmDialog } from '@theia/core/lib/browser/dialogs';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { EditorManager } from '@theia/editor/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { BinaryBuffer } from '@theia/core/lib/common/buffer';

export const ZEUIDE_WELCOME_ID = 'zeuide-welcome';

const STARTER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My first ZeuIDE project</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #101114; color: #f5f5f6; font: 16px/1.6 system-ui, sans-serif; }
    main { max-width: 640px; padding: 36px; border: 1px solid #343641; border-radius: 20px; background: #191a20; }
    h1 { margin-top: 0; font-size: clamp(2rem, 7vw, 3.5rem); line-height: 1.05; }
    p { color: #b6b8c2; }
    button { min-height: 44px; padding: 0 16px; border: 1px solid #3c3c3c; border-radius: 8px; background: #000; color: #fff; font: inherit; font-weight: 700; }
  </style>
</head>
<body><main>
  <p>YOUR FIRST ZEU IDE PROJECT</p>
  <h1>Hello, developer.</h1>
  <p>Edit this page, ask AI Chat for help, then use <strong>Run Project</strong> to preview it.</p>
  <button onclick="document.querySelector('p').textContent = 'You changed the page!'">Try editing the page</button>
</main></body>
</html>
`;

@injectable()
export class WelcomeWidget extends ReactWidget {
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(FileService) protected readonly files: FileService;
    @inject(EditorManager) protected readonly editors: EditorManager;
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(PreferenceService) protected readonly preferences: PreferenceService;

    protected recent: Array<{ uri: string; label: string }> = [];
    protected hasWorkspace = false;

    @postConstruct()
    protected init(): void {
        this.id = ZEUIDE_WELCOME_ID;
        this.title.label = 'Welcome';
        this.title.caption = 'Start a project with ZeuIDE';
        this.title.iconClass = 'codicon codicon-home';
        this.title.closable = true;
        this.addClass('zeuide-welcome-widget');
        this.workspace.onWorkspaceChanged(() => void this.refresh());
        void this.refresh();
    }

    async refresh(): Promise<void> {
        this.hasWorkspace = this.workspace.tryGetRoots().length > 0;
        try {
            this.recent = (await this.workspace.recentWorkspaces()).slice(0, 6).map(uri => ({
                uri,
                label: new URI(uri).path.base || uri
            }));
        } catch {
            this.recent = [];
        }
        this.update();
    }

    protected async runCommand(command: string): Promise<void> {
        if (!this.commands.getCommand(command)) {
            this.messages.warn('This action is unavailable in the current ZeuIDE build.');
            return;
        }
        await this.commands.executeCommand(command);
    }

    protected async openRecent(uri: string): Promise<void> {
        try { this.workspace.open(new URI(uri)); }
        catch (error) { this.messages.error(`Could not open workspace: ${error instanceof Error ? error.message : String(error)}`); }
    }

    protected async createStarter(): Promise<void> {
        const root = this.workspace.tryGetRoots()[0];
        if (!root) {
            this.messages.info('Open a folder first, then create a starter page in it.');
            await this.runCommand('workspace:openFolder');
            return;
        }
        const target = root.resource.resolve('index.html');
        if (await this.files.exists(target)) {
            const openExisting = await new ConfirmDialog({
                title: 'Starter page already exists',
                msg: 'Open the existing index.html? ZeuIDE will not overwrite your file.',
                ok: 'Open Existing'
            }).open();
            if (openExisting) { await this.editors.open(target); }
            return;
        }
        try {
            await this.files.createFile(target, BinaryBuffer.fromString(STARTER_HTML));
            await this.editors.open(target);
            this.messages.info('Created index.html. Use Run Project to preview it.');
        } catch (error) {
            this.messages.error(`Could not create the starter page: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    protected async copyDiagnostics(): Promise<void> {
        const confirmed = await new ConfirmDialog({
            title: 'Copy diagnostics?',
            msg: 'ZeuIDE will copy its version, browser/platform, selected AI provider, privacy preferences, and workspace count. It will not include workspace names, file contents, prompts, API keys, or logs. Nothing is sent automatically.',
            ok: 'Copy Diagnostics'
        }).open();
        if (!confirmed) { return; }
        const payload = {
            app: 'ZeuIDE',
            version: '0.1.0',
            platform: navigator.platform,
            userAgent: navigator.userAgent,
            provider: this.preferences.get<string>('zeuide.ai.provider', 'ollama'),
            localOnly: this.preferences.get<boolean>('zeuide.security.localOnly', false),
            secretScanPolicy: this.preferences.get<string>('zeuide.security.secretScanPolicy', 'warn'),
            workspaceCount: this.workspace.tryGetRoots().length
        };
        const text = JSON.stringify(payload, null, 2);
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const field = document.createElement('textarea');
            field.value = text;
            field.setAttribute('readonly', '');
            field.style.position = 'fixed';
            field.style.opacity = '0';
            document.body.appendChild(field);
            field.select();
            const copied = document.execCommand('copy');
            field.remove();
            if (!copied) {
                this.messages.warn('Clipboard access failed. Allow clipboard access and try again.');
                return;
            }
        }
        this.messages.info('Diagnostics copied. Review the contents before sharing them.');
    }

    protected render(): React.ReactNode {
        return <div className="zeuide-welcome">
            <header className="zeuide-welcome-hero">
                <span className="zeuide-welcome-logo" role="img" aria-label="ZEUS stag emblem" />
                <div><div className="zeuide-welcome-eyebrow">YOUR DEVELOPMENT WORKSPACE</div>
                    <h1>{this.hasWorkspace ? 'Welcome back.' : 'Build something good.'}</h1>
                    <p>Code, run, preview, and get help from AI in one workspace.</p>
                </div>
            </header>
            <section className="zeuide-welcome-actions" aria-label="Get started">
                <button className="zeuide-welcome-primary" onClick={() => void this.runCommand('workspace:openFolder')}>
                    <i className="codicon codicon-folder-opened" /> Open a project folder
                </button>
                <button onClick={() => void this.runCommand('zeuide.runProject')} disabled={!this.hasWorkspace}>
                    <i className="codicon codicon-play" /> Run and preview
                </button>
                <button onClick={() => void this.runCommand('zeuide.modelManager.toggle')}>
                    <i className="codicon codicon-settings-gear" /> Set up AI
                </button>
                <button onClick={() => void this.createStarter()}>
                    <i className="codicon codicon-file-code" /> Create a starter page
                </button>
            </section>
            <div className="zeuide-welcome-columns">
                <section className="zeuide-welcome-card">
                    <h2>Recent projects</h2>
                    {this.recent.length === 0
                        ? <p className="zeuide-welcome-muted">Your recently opened folders will appear here.</p>
                        : <ul>{this.recent.map(item => <li key={item.uri}>
                            <button className="zeuide-welcome-recent" onClick={() => void this.openRecent(item.uri)}>
                                <i className="codicon codicon-folder" /><span>{item.label}</span>
                            </button>
                        </li>)}</ul>}
                </section>
                <section className="zeuide-welcome-card">
                    <h2>Make ZeuIDE yours</h2>
                    <p>Choose a local model or connect a cloud provider. Cloud data sharing stays blocked until you approve it.</p>
                    <button className="zeuide-welcome-link" onClick={() => void this.runCommand('zeuide.modelManager.toggle')}>Choose a provider and model <i className="codicon codicon-arrow-right" /></button>
                    <button className="zeuide-welcome-link" onClick={() => void this.runCommand('zeuide.security.showStatus')}>Review AI privacy controls <i className="codicon codicon-arrow-right" /></button>
                </section>
            </div>
            <footer className="zeuide-welcome-footer">
                <a href="https://github.com/Polyte/zeusIDE/releases" target="_blank" rel="noreferrer">View releases</a>
                <button onClick={() => void this.copyDiagnostics()}>Copy diagnostics…</button>
                <button onClick={() => void this.runCommand('zeuide.window.reload')}>Reload IDE</button>
            </footer>
        </div>;
    }
}
