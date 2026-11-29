import { inject, injectable } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { FrontendApplication, CommonMenus, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { WelcomeWidget, ZEUIDE_WELCOME_ID } from './welcome-widget';

export const OPEN_ZEUIDE_WELCOME: Command = { id: 'zeuide.welcome.open', label: 'Help: Open ZeuIDE Welcome' };
export const RELOAD_ZEUIDE_WINDOW: Command = { id: 'zeuide.window.reload', label: 'Developer: Reload ZeuIDE Window' };

@injectable()
export class WelcomeContribution extends AbstractViewContribution<WelcomeWidget> implements FrontendApplicationContribution {
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(WindowService) protected readonly windowService: WindowService;

    constructor() {
        super({ widgetId: ZEUIDE_WELCOME_ID, widgetName: 'Welcome', defaultWidgetOptions: { area: 'main' }, toggleCommandId: OPEN_ZEUIDE_WELCOME.id });
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OPEN_ZEUIDE_WELCOME, { execute: async () => {
            const widget = await this.openView({ activate: true, reveal: true });
            await widget.refresh();
        } });
        commands.registerCommand(RELOAD_ZEUIDE_WINDOW, { execute: () => this.windowService.reload() });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(CommonMenus.HELP, { commandId: OPEN_ZEUIDE_WELCOME.id, label: 'ZeuIDE Welcome' });
    }

    async onDidInitializeLayout(_app: FrontendApplication): Promise<void> {
        await this.workspace.ready;
        if (this.workspace.tryGetRoots().length === 0) {
            const widget = await this.openView({ activate: true, reveal: true });
            await widget.refresh();
        }
    }
}
