import { injectable, inject } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { CommonMenus, FrontendApplication } from '@theia/core/lib/browser';
import { Command, CommandRegistry, MenuModelRegistry, MessageService } from '@theia/core/lib/common';
import { EditorManager } from '@theia/editor/lib/browser';
import { HtmlPreviewWidget } from './html-preview-widget';

export const OPEN_HTML_PREVIEW: Command = { id: 'zeuide.htmlPreview.open', label: 'HTML: Open Preview' };

@injectable()
export class HTMLPreviewContribution extends AbstractViewContribution<HtmlPreviewWidget> {
    @inject(EditorManager) protected readonly editors: EditorManager;
    @inject(MessageService) protected readonly messages: MessageService;

    constructor() {
        super({ widgetId: 'zeuide-html-preview', widgetName: 'HTML Preview', defaultWidgetOptions: { area: 'right', rank: 700 }, toggleCommandId: 'zeuide.htmlPreview.toggle', toggleKeybinding: 'ctrlcmd+alt+v' });
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OPEN_HTML_PREVIEW, { execute: async () => {
            const resource = this.editors.currentEditor?.getResourceUri();
            if (!resource) { this.messages.info('Open an HTML file first, or drop an HTML file into the preview panel.'); return; }
            const widget = await this.openView({ activate: true, reveal: true });
            await widget.open(resource);
        } });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, { commandId: OPEN_HTML_PREVIEW.id, label: 'HTML Preview' });
        menus.registerMenuAction(CommonMenus.VIEW, { commandId: OPEN_HTML_PREVIEW.id, label: OPEN_HTML_PREVIEW.label, order: '8_html_preview' });
    }

    async onStart(_app: FrontendApplication): Promise<void> { /* Leave the preview closed until requested. */ }
}
