import { ContainerModule } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { ColorContribution } from '@theia/core/lib/browser/color-application-contribution';
import { AboutDialog } from '@theia/core/lib/browser/about-dialog';
import { ZeuIDEBrandingContribution } from './zeuide-branding-contribution';
import { ZeuIDEColorContribution } from './zeuide-branding-color-contribution';
import { ZeuIDEAboutDialog } from './zeuide-about-dialog';
import '../../src/browser/branding.css';

/**
 * ZeuIDE branding frontend module.
 *
 * Wired into the applications via the `theiaExtensions.frontend` entry in this
 * package's package.json, so simply declaring a workspace dependency on
 * `zeuide-branding` loads it into a Theia application.
 */
export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    bind(ZeuIDEBrandingContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(ZeuIDEBrandingContribution);

    bind(ZeuIDEColorContribution).toSelf().inSingletonScope();
    bind(ColorContribution).toService(ZeuIDEColorContribution);

    // Credit the developer/owner in the Help > About dialog.
    bind(ZeuIDEAboutDialog).toSelf().inSingletonScope();
    rebind(AboutDialog).to(ZeuIDEAboutDialog).inSingletonScope();
});
