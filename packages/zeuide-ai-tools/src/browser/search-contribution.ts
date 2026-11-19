/**
 * View contribution for the ZeuIDE Semantic Search panel: registers the view in
 * the left activity bar with an icon, a toggle command, a View-menu item and a
 * keybinding.
 */

import { injectable } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { CommonMenus, FrontendApplicationContribution, FrontendApplication } from '@theia/core/lib/browser';
import { SemanticSearchWidget, SEARCH_WIDGET_ID } from './search-widget';

export const OpenSemanticSearchCommand: Command = {
    id: 'zeuide.search.toggle',
    label: 'ZeuIDE: Toggle Semantic Search'
};

@injectable()
export class SemanticSearchViewContribution
    extends AbstractViewContribution<SemanticSearchWidget>
    implements FrontendApplicationContribution {

    constructor() {
        super({
            widgetId: SEARCH_WIDGET_ID,
            widgetName: 'Semantic Search',
            defaultWidgetOptions: { area: 'left', rank: 500 },
            toggleCommandId: OpenSemanticSearchCommand.id,
            toggleKeybinding: 'ctrlcmd+alt+s'
        });
    }

    async onStart(_app: FrontendApplication): Promise<void> {
        // Leave the panel closed by default; the user opens it on demand.
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OpenSemanticSearchCommand, {
            execute: () => this.openView({ activate: true, reveal: true })
        });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, {
            commandId: OpenSemanticSearchCommand.id,
            label: 'Semantic Search'
        });
    }
}
