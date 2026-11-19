/**
 * View contribution for the ZeuIDE AI chat panel: registers the view in the
 * right side panel with an activity-bar icon, an "Open AI Chat" command, a View
 * menu item and a keybinding (Ctrl+Alt+I / Cmd+Alt+I).
 */

import { injectable } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { CommonMenus } from '@theia/core/lib/browser';
import { FrontendApplicationContribution, FrontendApplication } from '@theia/core/lib/browser';
import { AIChatWidget, AI_CHAT_WIDGET_ID } from './ai-chat-widget';

export const OpenAIChatCommand: Command = {
    id: 'zeuide.ai.chat.toggle',
    label: 'AI: Toggle Chat Panel'
};

@injectable()
export class AIChatViewContribution
    extends AbstractViewContribution<AIChatWidget>
    implements FrontendApplicationContribution {

    constructor() {
        super({
            widgetId: AI_CHAT_WIDGET_ID,
            widgetName: 'AI Chat',
            defaultWidgetOptions: { area: 'right', rank: 100 },
            toggleCommandId: OpenAIChatCommand.id,
            toggleKeybinding: 'ctrlcmd+alt+i'
        });
    }

    async onStart(_app: FrontendApplication): Promise<void> {
        // Leave the panel closed by default; the user opens it on demand.
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OpenAIChatCommand, {
            execute: () => this.openView({ activate: true, reveal: true })
        });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, {
            commandId: OpenAIChatCommand.id,
            label: 'AI Chat'
        });
    }
}
