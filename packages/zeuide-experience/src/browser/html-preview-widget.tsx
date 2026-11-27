import * as React from '@theia/core/shared/react';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { MessageService } from '@theia/core/lib/common/message-service';
import URI from '@theia/core/lib/common/uri';

export const HTML_PREVIEW_ID = 'zeuide-html-preview';

@injectable()
export class HtmlPreviewWidget extends ReactWidget {
    @inject(FileService) protected readonly fileService: FileService;
    @inject(MessageService) protected readonly messages: MessageService;
    private html = '';
    private resource: URI | undefined;
    private loading = false;
    private error = '';

    @postConstruct()
    protected init(): void {
        this.id = HTML_PREVIEW_ID;
        this.title.label = 'HTML Preview';
        this.title.caption = 'Drop an HTML file here to preview it';
        this.title.iconClass = 'codicon codicon-open-preview';
        this.title.closable = true;
        this.addClass('zeuide-html-preview');
        this.node.addEventListener('dragover', this.onDragOver);
        this.node.addEventListener('drop', this.onDrop);
        this.update();
    }

    dispose(): void {
        this.node.removeEventListener('dragover', this.onDragOver);
        this.node.removeEventListener('drop', this.onDrop);
        super.dispose();
    }

    protected onActivateRequest(message: Message): void { super.onActivateRequest(message); this.node.focus(); }

    async open(resource: URI): Promise<void> {
        if (!/\.html?$/i.test(resource.path.toString())) {
            this.messages.warn('HTML Preview accepts .html and .htm files.');
            return;
        }
        this.resource = resource;
        this.loading = true;
        this.error = '';
        this.title.label = resource.path.base;
        this.update();
        try {
            const content = await this.fileService.readFile(resource);
            this.html = content.value.toString();
            this.title.caption = resource.toString();
        } catch (error) {
            this.error = error instanceof Error ? error.message : String(error);
            this.html = '';
        } finally {
            this.loading = false;
            this.update();
        }
    }

    private onDragOver = (event: DragEvent): void => {
        event.preventDefault();
        if (event.dataTransfer) { event.dataTransfer.dropEffect = 'copy'; }
        this.node.classList.add('html-preview-drop-active');
    };
    private onDrop = (event: DragEvent): void => {
        event.preventDefault();
        this.node.classList.remove('html-preview-drop-active');
        const transfer = event.dataTransfer;
        if (!transfer) { return; }
        const uriList = transfer.getData('text/uri-list').split(/\r?\n/).find(line => line && !line.startsWith('#'));
        const plain = transfer.getData('text/plain').trim();
        let uri: URI | undefined;
        const candidate = uriList || plain;
        if (candidate && (/^(file|vscode|theia):\/\//i.test(candidate))) {
            try { uri = new URI(candidate); } catch { /* fall through to native file data */ }
        }
        if (!uri && transfer.files.length) {
            const file = transfer.files[0] as File & { path?: string };
            if (file.path) { uri = URI.fromFilePath(file.path); }
        }
        if (!uri) { this.messages.warn('Drop an HTML file from the workspace or your file manager.'); return; }
        void this.open(uri);
    };

    protected render(): React.ReactNode {
        if (this.loading) { return <div className="html-preview-empty">Loading HTML…</div>; }
        if (this.error) { return <div className="html-preview-empty error">Could not preview this file: {this.error}</div>; }
        if (!this.resource) {
            return <div className="html-preview-empty"><i className="codicon codicon-file-code" /><h3>HTML Preview</h3><p>Drop an .html or .htm file here to preview it.</p><p>Or open an HTML file and run <b>HTML: Open Preview</b>.</p></div>;
        }
        return <div className="html-preview-frame-wrap"><iframe title={`Preview of ${this.resource.path.base}`} sandbox="" srcDoc={this.html} /></div>;
    }
}
