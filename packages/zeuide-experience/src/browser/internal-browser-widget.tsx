import * as React from '@theia/core/shared/react';
import { injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';

export const INTERNAL_BROWSER_ID = 'zeuide-internal-browser';

@injectable()
export class InternalBrowserWidget extends ReactWidget {
    private address = 'http://localhost:3000';
    private draft = this.address;
    private reloadVersion = 0;
    private launchMessage = '';
    private readonly frameRef = React.createRef<HTMLIFrameElement>();
    private activeTool: 'console' | 'network' | 'elements' = 'console';
    private pickMode = false;
    private inspectStatus = 'Open a page to collect console and network activity.';
    private consoleEntries: Array<{ kind: string; text: string; time: string }> = [];
    private networkEntries: Array<{ method: string; url: string; status: string; duration: string }> = [];
    private selectedElement = '';
    private frameWindow?: Window;

    @postConstruct()
    protected init(): void {
        this.id = INTERNAL_BROWSER_ID;
        this.title.label = 'Internal Browser';
        this.title.caption = 'Browse and inspect websites';
        this.title.iconClass = 'codicon codicon-globe';
        this.title.closable = true;
        this.addClass('zeuide-internal-browser');
        this.update();
    }

    protected onActivateRequest(message: Message): void {
        super.onActivateRequest(message);
        this.node.focus();
    }

    open(url: string): void {
        this.navigate(url);
    }

    async openAndWait(url: string): Promise<void> {
        let target: URL;
        try {
            target = new URL(url.includes('://') ? url : `http://${url}`);
            if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
                throw new Error('Run Project previews must use localhost.');
            }
        } catch (error) {
            this.title.caption = error instanceof Error ? error.message : 'Enter a valid local app URL.';
            return;
        }
        this.draft = target.toString();
        this.launchMessage = 'Waiting for the project server…';
        this.update();
        const deadline = Date.now() + 60000;
        let ready = false;
        while (Date.now() < deadline) {
            try {
                await fetch(target.toString(), { mode: 'no-cors', cache: 'no-store' });
                ready = true;
                break;
            } catch { await new Promise(resolve => setTimeout(resolve, 400)); }
        }
        this.launchMessage = ready ? 'Project server is ready.' : 'The server did not respond yet. Check the Run Project terminal and reload when it is ready.';
        this.navigate(target.toString());
        this.update();
        setTimeout(() => { this.launchMessage = ''; this.update(); }, ready ? 2200 : 10000);
    }

    private navigate(url: string): void {
        const candidate = url.trim();
        try {
            const parsed = new URL(candidate.includes('://') ? candidate : `http://${candidate}`);
            if (!['http:', 'https:'].includes(parsed.protocol)) { throw new Error('Only HTTP and HTTPS addresses are supported.'); }
            this.address = parsed.toString();
            this.draft = this.address;
            this.consoleEntries = [];
            this.networkEntries = [];
            this.selectedElement = '';
            this.inspectStatus = 'Loading page…';
            this.title.label = parsed.host;
            this.title.caption = this.address;
            this.update();
        } catch (error) {
            this.title.label = 'Internal Browser';
            this.title.caption = error instanceof Error ? error.message : 'Enter a valid web address.';
            this.update();
        }
    }

    private connectFrame(): void {
        const frame = this.frameRef.current;
        const frameWindow = frame?.contentWindow;
        if (!frameWindow) { return; }
        const win = frameWindow as Window & typeof globalThis;
        try {
            // Access is intentionally limited to same-origin frames by the browser.
            const doc = win.document;
            this.frameWindow = win;
            this.inspectStatus = `Inspecting ${win.location.host}`;
            const pushConsole = (kind: string, args: unknown[]): void => {
                this.consoleEntries = [...this.consoleEntries, { kind, text: args.map(value => {
                    try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return String(value); }
                }).join(' '), time: new Date().toLocaleTimeString() }].slice(-300);
                this.update();
            };
            for (const kind of ['log', 'info', 'warn', 'error', 'debug'] as const) {
                const original = win.console[kind].bind(win.console);
                win.console[kind] = (...args: unknown[]) => { original(...args); pushConsole(kind, args); };
            }
            win.addEventListener('error', event => pushConsole('error', [(event as ErrorEvent).message || 'Page error']));
            win.addEventListener('unhandledrejection', event => pushConsole('error', [`Unhandled rejection: ${String((event as PromiseRejectionEvent).reason)}`]));
            const recordNetwork = (method: string, url: string, status: string, duration: number): void => {
                this.networkEntries = [...this.networkEntries, { method, url, status, duration: `${Math.round(duration)} ms` }].slice(-500);
                this.update();
            };
            const originalFetch = win.fetch.bind(win);
            win.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
                const started = performance.now();
                const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
                const method = init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET');
                try { const response = await originalFetch(input, init); recordNetwork(method, url, String(response.status), performance.now() - started); return response; }
                catch (error) { recordNetwork(method, url, 'failed', performance.now() - started); throw error; }
            };
            const XHR = win.XMLHttpRequest;
            const originalOpen = XHR.prototype.open;
            const originalSend = XHR.prototype.send;
            XHR.prototype.open = function(method: string, url: string | URL, ...args: unknown[]): void {
                (this as XMLHttpRequest & { __zeuMethod?: string; __zeuUrl?: string }).__zeuMethod = method;
                (this as XMLHttpRequest & { __zeuUrl?: string }).__zeuUrl = String(url);
                (originalOpen as (...values: unknown[]) => void).call(this, method, url, ...args);
            };
            XHR.prototype.send = function(...args: unknown[]): void {
                const xhr = this as XMLHttpRequest & { __zeuMethod?: string; __zeuUrl?: string };
                const started = performance.now();
                xhr.addEventListener('loadend', () => recordNetwork(xhr.__zeuMethod || 'GET', xhr.__zeuUrl || '', String(xhr.status || 'failed'), performance.now() - started), { once: true });
                (originalSend as (...values: unknown[]) => void).apply(this, args);
            };
            const describe = (element: Element): string => {
                const attrs = Array.from(element.attributes).slice(0, 6).map(a => `${a.name}="${a.value.slice(0, 100)}"`).join(' ');
                const rect = element.getBoundingClientRect();
                return `<${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/).join('.')}` : ''}> ${attrs}\n${Math.round(rect.width)} × ${Math.round(rect.height)} px\n${(element.textContent || '').trim().slice(0, 240)}`;
            };
            doc.addEventListener('pointerover', event => {
                if (!this.pickMode) { return; }
                const element = event.target as HTMLElement;
                element.style.setProperty('outline', '2px solid #000', 'important');
                element.style.setProperty('box-shadow', '0 0 0 4px #fff', 'important');
                this.selectedElement = describe(element);
                this.update();
            });
            doc.addEventListener('click', event => {
                if (!this.pickMode) { return; }
                event.preventDefault(); event.stopPropagation();
                const element = event.target as Element;
                this.selectedElement = describe(element);
                this.pickMode = false;
                this.update();
            }, true);
            // Performance entries include resources requested before the inspector attached.
            for (const entry of win.performance.getEntriesByType('resource')) {
                const resource = entry as PerformanceResourceTiming;
                recordNetwork('GET', resource.name, 'loaded', resource.duration);
            }
            void doc;
        } catch {
            this.frameWindow = undefined;
            this.inspectStatus = 'This site blocks in-frame inspection. Try a local project or a page served from the IDE origin.';
        }
        this.update();
    }

    private clearToolEntries(): void {
        if (this.activeTool === 'console') { this.consoleEntries = []; }
        if (this.activeTool === 'network') { this.networkEntries = []; }
        this.update();
    }

    protected render(): React.ReactNode {
        return <div className="zeuide-browser-shell">
            <form className="zeuide-browser-toolbar" onSubmit={event => { event.preventDefault(); this.navigate(this.draft); }}>
                <button className="theia-button secondary" type="button" title="Reload page" onClick={() => { this.reloadVersion++; this.update(); }}><i className="codicon codicon-refresh" /></button>
                <input aria-label="Web address" value={this.draft} onChange={event => { this.draft = event.currentTarget.value; this.update(); }} />
                <button className="theia-button" type="submit">Go</button>
            </form>
            {this.launchMessage && <div className="zeuide-browser-launch-message" role="status">{this.launchMessage}</div>}
            <iframe ref={this.frameRef} key={`${this.address}:${this.reloadVersion}`} title="ZeuIDE internal browser" src={this.address} onLoad={() => this.connectFrame()}
                sandbox="allow-scripts allow-forms allow-same-origin allow-popups" allow="clipboard-read; clipboard-write" />
            <section className="zeuide-browser-devtools" aria-label="Browser developer tools">
                <div className="zeuide-browser-devtools-tabs">
                    {(['console', 'network', 'elements'] as const).map(tool => <button key={tool} className={this.activeTool === tool ? 'active' : ''} onClick={() => { this.activeTool = tool; this.update(); }}>{tool === 'network' ? 'Network' : tool[0].toUpperCase() + tool.slice(1)}</button>)}
                    <span className="zeuide-browser-inspect-status">{this.inspectStatus}</span>
                    {this.activeTool === 'elements' && <button className={this.pickMode ? 'active' : ''} onClick={() => { this.pickMode = !this.pickMode; this.update(); }}><i className="codicon codicon-inspect" /> Select element</button>}
                    <button title="Clear current tool" onClick={() => this.clearToolEntries()}><i className="codicon codicon-clear-all" /></button>
                </div>
                <div className="zeuide-browser-devtools-content">
                    {this.activeTool === 'console' && (this.consoleEntries.length
                        ? this.consoleEntries.map((entry, i) => <div key={i} className={`zeuide-browser-console-row is-${entry.kind}`}><time>{entry.time}</time><span>{entry.text}</span></div>)
                        : <div className="zeuide-browser-tools-empty">Console messages from the page will appear here.</div>)}
                    {this.activeTool === 'network' && (this.networkEntries.length
                        ? <table><thead><tr><th>Method</th><th>URL</th><th>Status</th><th>Time</th></tr></thead><tbody>{this.networkEntries.map((entry, i) => <tr key={i}><td>{entry.method}</td><td title={entry.url}>{entry.url}</td><td>{entry.status}</td><td>{entry.duration}</td></tr>)}</tbody></table>
                        : <div className="zeuide-browser-tools-empty">Requests from the page will appear here.</div>)}
                    {this.activeTool === 'elements' && <pre>{this.selectedElement || 'Choose “Select element”, then click an element in the page.'}</pre>}
                </div>
            </section>
        </div>;
    }
}
