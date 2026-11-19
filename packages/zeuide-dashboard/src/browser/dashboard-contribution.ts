/**
 * View contribution for the ZeuIDE Developer Dashboard. Opens the dashboard in
 * the main editor area via an "Open Developer Dashboard" command (also in the
 * View menu, keybinding Ctrl+Alt+D / Cmd+Alt+D).
 */

import { injectable } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { CommonMenus } from '@theia/core/lib/browser';
import { DashboardWidget, DASHBOARD_WIDGET_ID } from './dashboard-widget';

export const OpenDashboardCommand: Command = {
    id: 'zeuide.dashboard.open',
    label: 'View: Open Developer Dashboard',
};

@injectable()
export class DashboardViewContribution extends AbstractViewContribution<DashboardWidget> {

    constructor() {
        super({
            widgetId: DASHBOARD_WIDGET_ID,
            widgetName: 'Developer Dashboard',
            defaultWidgetOptions: { area: 'main' },
            toggleCommandId: OpenDashboardCommand.id,
            toggleKeybinding: 'ctrlcmd+alt+d',
        });
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OpenDashboardCommand, {
            execute: () => this.openView({ activate: true, reveal: true }),
        });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, {
            commandId: OpenDashboardCommand.id,
            label: 'Developer Dashboard',
        });
    }
}
