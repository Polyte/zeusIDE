import { ContainerModule } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { ColorContribution } from '@theia/core/lib/browser/color-application-contribution';
import { ZeuIDEBrandingContribution } from './zeuide-branding-contribution';
import { ZeuIDEColorContribution } from './zeuide-branding-color-contribution';

/**
 * ZeuIDE branding frontend module.
 *
 * Wired into the applications via the `theiaExtensions.frontend` entry in this
 * package's package.json, so simply declaring a workspace dependency on
 * `zeuide-branding` loads it into a Theia application.
 */
export default new ContainerModule(bind => {
    bind(ZeuIDEBrandingContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(ZeuIDEBrandingContribution);

    bind(ZeuIDEColorContribution).toSelf().inSingletonScope();
    bind(ColorContribution).toService(ZeuIDEColorContribution);
});
