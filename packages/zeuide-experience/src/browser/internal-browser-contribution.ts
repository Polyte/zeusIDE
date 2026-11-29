import { injectable, inject } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { FrontendApplication, CommonMenus } from '@theia/core/lib/browser';
import { SingleTextInputDialog } from '@theia/core/lib/browser/dialogs';
import { Command, CommandRegistry, MenuModelRegistry, MessageService } from '@theia/core/lib/common';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { SidePanelItemVisibility } from '@theia/core/lib/browser/shell/side-panel-item-visibility';
import URI from '@theia/core/lib/common/uri';
import { InternalBrowserWidget } from './internal-browser-widget';

export const RUN_PROJECT: Command = { id: 'zeuide.runProject', label: 'Run Project in Internal Browser' };

@injectable()
export class InternalBrowserContribution extends AbstractViewContribution<InternalBrowserWidget> {
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(TerminalService) protected readonly terminals: TerminalService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(FileService) protected readonly files: FileService;
    @inject(SidePanelItemVisibility) protected readonly sidePanelVisibility: SidePanelItemVisibility;

    constructor() {
        super({ widgetId: 'zeuide-internal-browser', widgetName: 'Browser', defaultWidgetOptions: { area: 'right', rank: 90 }, toggleCommandId: 'zeuide.internalBrowser.toggle' });
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(RUN_PROJECT, { execute: async () => {
            const root = this.workspace.tryGetRoots()[0];
            if (!root) { this.messages.warn('Open a project folder before running it.'); return; }
            const defaults = await this.detectProjectDefaults(root.resource);
            const command = await new SingleTextInputDialog({
                title: 'Run Project — enter a start command',
                initialValue: defaults.command,
                placeholder: 'npm run dev'
            }).open();
            if (!command?.trim()) { return; }
            const url = await new SingleTextInputDialog({
                title: 'App Address — enter the local URL',
                initialValue: defaults.url,
                placeholder: 'http://localhost:3000'
            }).open();
            if (!url?.trim()) { return; }

            try {
                const terminal = await this.terminals.newTerminal({ title: 'Run Project', cwd: root.resource, destroyTermOnClose: false });
                await this.terminals.open(terminal);
                terminal.sendText(`${command.trim()}\n`);
                const browser = await this.openView({ activate: true, reveal: true });
                await browser.openAndWait(url);
            } catch (error) {
                this.messages.error(`Could not run project: ${error instanceof Error ? error.message : String(error)}`);
            }
        } });
        commands.registerCommand({ id: 'zeuide.runDebug', label: 'Start Debugging' }, {
            execute: () => commands.executeCommand('workbench.action.debug.start')
        });
    }

    private async detectProjectDefaults(root: URI): Promise<{ command: string; url: string }> {
        let scripts: Record<string, string> = {};
        try {
            const packageUri = root.resolve('package.json');
            if (await this.files.exists(packageUri)) {
                const manifest = JSON.parse((await this.files.readFile(packageUri)).value.toString()) as { packageManager?: string; scripts?: Record<string, string> };
                scripts = manifest.scripts ?? {};
                const manager = manifest.packageManager?.split('@')[0]
                    || (await this.files.exists(root.resolve('pnpm-lock.yaml')) ? 'pnpm'
                        : await this.files.exists(root.resolve('yarn.lock')) ? 'yarn'
                            : 'npm');
                const scriptName = ['dev', 'start', 'serve'].find(name => scripts[name]);
                if (scriptName) {
                    const script = scripts[scriptName];
                    const url = this.detectLocalUrl(script);
                    const command = manager === 'npm' && scriptName === 'start'
                        ? 'npm start'
                        : `${manager} ${manager === 'npm' ? 'run ' : ''}${scriptName}`;
                    return { command, url };
                }
            }
        } catch { /* Keep a working npm/Vite default if no readable manifest exists. */ }
        return { command: 'npm run dev', url: 'http://localhost:5173' };
    }

    private detectLocalUrl(script: string): string {
        const portText = script.match(/(?:--port(?:=|\s+)|\bPORT=|-p\s+)(\d{2,5})/)?.[1];
        const port = portText ? Number(portText) : /vite/i.test(script) ? 5173
            : /astro/i.test(script) ? 4321
                : /ng serve|angular/i.test(script) ? 4200
                    : /webpack/i.test(script) ? 8080
                        : 3000;
        return `http://localhost:${port}`;
    }

    override registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, { commandId: RUN_PROJECT.id, label: RUN_PROJECT.label });
    }

    async onStart(_app: FrontendApplication): Promise<void> {
        await this.sidePanelVisibility.ready;
        this.sidePanelVisibility.setHidden('zeuide-internal-browser', false);
    }
}
