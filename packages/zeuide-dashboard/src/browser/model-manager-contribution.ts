/**
 * View contribution for the ZeuIDE AI Model Manager. Registers the view in the
 * left side panel with an activity-bar icon, an "Open Model Manager" command, a
 * View-menu item and a keybinding (Ctrl+Alt+M / Cmd+Alt+M).
 */

import { injectable } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { CommonMenus } from '@theia/core/lib/browser';
import { ModelManagerWidget, MODEL_MANAGER_WIDGET_ID } from './model-manager-widget';

export const OpenModelManagerCommand: Command = {
    id: 'zeuide.modelManager.toggle',
    label: 'AI: Open Model Manager',
};

@injectable()
export class ModelManagerViewContribution extends AbstractViewContribution<ModelManagerWidget> {

    constructor() {
        super({
            widgetId: MODEL_MANAGER_WIDGET_ID,
            widgetName: 'Model Manager',
            defaultWidgetOptions: { area: 'left', rank: 400 },
            toggleCommandId: OpenModelManagerCommand.id,
            toggleKeybinding: 'ctrlcmd+alt+m',
        });
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OpenModelManagerCommand, {
            execute: () => this.openView({ activate: true, reveal: true }),
        });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, {
            commandId: OpenModelManagerCommand.id,
            label: 'AI Model Manager',
        });
    }
}
