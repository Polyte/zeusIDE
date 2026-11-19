/**
 * View contribution for the ZeuIDE Agent Mode panel: registers the view in the
 * left side panel with an activity-bar icon, an "Open Agent Mode" command, a
 * View-menu item and a keybinding (Ctrl+Alt+A / Cmd+Alt+A).
 */

import { injectable } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { CommonMenus, FrontendApplicationContribution, FrontendApplication } from '@theia/core/lib/browser';
import { AgentModeWidget, AGENT_MODE_WIDGET_ID } from './agent-mode-widget';

export const OpenAgentModeCommand: Command = {
    id: 'zeuide.agent.toggle',
    label: 'Agent Mode: Toggle Panel',
};

@injectable()
export class AgentModeViewContribution
    extends AbstractViewContribution<AgentModeWidget>
    implements FrontendApplicationContribution {

    constructor() {
        super({
            widgetId: AGENT_MODE_WIDGET_ID,
            widgetName: 'Agent Mode',
            defaultWidgetOptions: { area: 'left', rank: 200 },
            toggleCommandId: OpenAgentModeCommand.id,
            toggleKeybinding: 'ctrlcmd+alt+a',
        });
    }

    async onStart(_app: FrontendApplication): Promise<void> {
        // Leave the panel closed by default; the user opens it on demand.
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OpenAgentModeCommand, {
            execute: () => this.openView({ activate: true, reveal: true }),
        });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, {
            commandId: OpenAgentModeCommand.id,
            label: 'Agent Mode',
        });
    }
}
