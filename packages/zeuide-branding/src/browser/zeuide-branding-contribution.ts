import { injectable, inject } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution, FrontendApplication } from '@theia/core/lib/browser';
import { ApplicationShell } from '@theia/core/lib/browser/shell/application-shell';
import { WindowTitleService } from '@theia/core/lib/browser/window/window-title-service';
import { ILogger } from '@theia/core/lib/common/logger';

export const ZEUIDE_PRODUCT_NAME = 'ZeuIDE';

/**
 * Frontend lifecycle contribution that stamps the ZeuIDE product name onto the
 * window title. It sets the document title eagerly (before the workbench has a
 * chance to render) and also feeds the branded name into Theia's
 * {@link WindowTitleService} so the computed title stays consistent.
 */
@injectable()
export class ZeuIDEBrandingContribution implements FrontendApplicationContribution {

    @inject(ILogger)
    protected readonly logger: ILogger;

    @inject(WindowTitleService)
    protected readonly windowTitleService: WindowTitleService;

    @inject(ApplicationShell)
    protected readonly shell: ApplicationShell;

    initialize(): void {
        // Earliest point we can influence the tab/window title.
        document.title = ZEUIDE_PRODUCT_NAME;
        this.windowTitleService.update({ appName: ZEUIDE_PRODUCT_NAME });
    }

    onStart(_app: FrontendApplication): void {
        this.windowTitleService.update({ appName: ZEUIDE_PRODUCT_NAME });
        this.logger.info(`ZeuIDE branding active — product "${ZEUIDE_PRODUCT_NAME}".`);
        const keepOneMobileSidePanelOpen = (): void => {
            if (!window.matchMedia('(max-width: 760px)').matches) { return; }
            const activeArea = this.shell.activeWidget && this.shell.getAreaFor(this.shell.activeWidget);
            if (activeArea === 'left' && this.shell.isExpanded('right')) {
                void this.shell.collapsePanel('right');
            } else if (activeArea === 'right' && this.shell.isExpanded('left')) {
                void this.shell.collapsePanel('left');
            } else if (this.shell.isExpanded('left') && this.shell.isExpanded('right')) {
                void this.shell.collapsePanel('right');
            }
        };
        this.shell.onDidChangeActiveWidget(keepOneMobileSidePanelOpen);
        window.addEventListener('resize', keepOneMobileSidePanelOpen);
    }
}
