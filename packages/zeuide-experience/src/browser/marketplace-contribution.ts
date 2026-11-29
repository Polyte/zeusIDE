import { injectable, inject } from '@theia/core/shared/inversify';
import { Command, CommandContribution, CommandRegistry, MenuContribution, MenuModelRegistry } from '@theia/core/lib/common';
import { MAIN_MENU_BAR } from '@theia/core/lib/common/menu/menu-types';
import { FrontendApplicationContribution, WidgetManager } from '@theia/core/lib/browser';
import { VSXExtensionsContribution } from '@theia/vsx-registry/lib/browser/vsx-extensions-contribution';
import { VSXExtensionsSearchModel } from '@theia/vsx-registry/lib/browser/vsx-extensions-search-model';
import { VSXExtensionsViewContainer } from '@theia/vsx-registry/lib/browser/vsx-extensions-view-container';
import { MarketplaceExtensionsModel } from './marketplace-extensions-model';

const OPEN_MARKETPLACE: Command = { id: 'zeuide.marketplace.open', label: 'All Marketplace Items' };
const BROWSE_EXTENSIONS: Command = { id: 'zeuide.marketplace.extensions', label: 'VS Code Extensions' };
const BROWSE_MCP: Command = { id: 'zeuide.marketplace.mcp', label: 'MCP Servers' };
const BROWSE_SKILLS: Command = { id: 'zeuide.marketplace.skills', label: 'Skills' };
const BROWSE_PLUGINS: Command = { id: 'zeuide.marketplace.plugins', label: 'Agent Plugins' };
const MARKETPLACE_MENU = [...MAIN_MENU_BAR, '8_marketplace'];

@injectable()
export class MarketplaceContribution implements CommandContribution, MenuContribution, FrontendApplicationContribution {
    @inject(VSXExtensionsContribution) protected readonly extensionView: VSXExtensionsContribution;
    @inject(VSXExtensionsSearchModel) protected readonly search: VSXExtensionsSearchModel;
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(MarketplaceExtensionsModel) protected readonly extensions: MarketplaceExtensionsModel;

    onStart(): void {
        this.widgets.onDidCreateWidget(({ widget }) => {
            if (widget instanceof VSXExtensionsViewContainer) {
                widget.onDidChangeVisibility(visible => this.extensions.setCatalogVisible(visible));
                this.extensions.setCatalogVisible(widget.isVisible);
            }
        });
    }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(OPEN_MARKETPLACE, { execute: () => this.open('') });
        commands.registerCommand(BROWSE_EXTENSIONS, { execute: () => this.open('@extensions') });
        commands.registerCommand(BROWSE_MCP, { execute: () => this.open('@mcp') });
        commands.registerCommand(BROWSE_SKILLS, { execute: () => this.open('@skills') });
        commands.registerCommand(BROWSE_PLUGINS, { execute: () => this.open('@agent-plugins') });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerSubmenu(MARKETPLACE_MENU, 'Marketplace', { sortString: '8_marketplace' });
        menus.registerMenuAction(MARKETPLACE_MENU, { commandId: OPEN_MARKETPLACE.id, label: 'All Marketplace Items', order: '1' });
        menus.registerMenuAction(MARKETPLACE_MENU, { commandId: BROWSE_EXTENSIONS.id, label: BROWSE_EXTENSIONS.label, order: '2' });
        menus.registerMenuAction(MARKETPLACE_MENU, { commandId: BROWSE_MCP.id, label: BROWSE_MCP.label, order: '3' });
        menus.registerMenuAction(MARKETPLACE_MENU, { commandId: BROWSE_SKILLS.id, label: BROWSE_SKILLS.label, order: '4' });
        menus.registerMenuAction(MARKETPLACE_MENU, { commandId: BROWSE_PLUGINS.id, label: BROWSE_PLUGINS.label, order: '5' });
    }

    protected async open(query: string): Promise<void> {
        this.search.query = query;
        await this.extensionView.openView({ activate: true, reveal: true });
    }
}
