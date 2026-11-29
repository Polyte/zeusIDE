import { ContainerModule } from '@theia/core/shared/inversify';
import { CommandContribution, MenuContribution } from '@theia/core/lib/common';
import { FrontendApplicationContribution, WidgetFactory, bindViewContribution } from '@theia/core/lib/browser';
import { PreferenceContribution } from '@theia/core/lib/common/preferences/preference-schema';
import { AppearancePreferences, AppearanceContribution } from './appearance';
import { HtmlPreviewWidget, HTML_PREVIEW_ID } from './html-preview-widget';
import { HTMLPreviewContribution } from './html-preview-contribution';
import { InternalBrowserWidget, INTERNAL_BROWSER_ID } from './internal-browser-widget';
import { InternalBrowserContribution } from './internal-browser-contribution';
import { MarketplaceContribution } from './marketplace-contribution';
import { VSXExtensionsModel } from '@theia/vsx-registry/lib/browser/vsx-extensions-model';
import { VSXExtensionsSearchModel } from '@theia/vsx-registry/lib/browser/vsx-extensions-search-model';
import { MarketplaceExtensionsModel, MarketplaceSearchModel } from './marketplace-extensions-model';
import '../../src/browser/style/experience.css';

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    bind(AppearancePreferences).toSelf().inSingletonScope();
    bind(PreferenceContribution).toService(AppearancePreferences);
    bind(AppearanceContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(AppearanceContribution);
    bind(CommandContribution).toService(AppearanceContribution);
    bind(MenuContribution).toService(AppearanceContribution);

    bind(HtmlPreviewWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: HTML_PREVIEW_ID, createWidget: () => ctx.container.get<HtmlPreviewWidget>(HtmlPreviewWidget) })).inSingletonScope();
    bindViewContribution(bind, HTMLPreviewContribution);
    bind(FrontendApplicationContribution).toService(HTMLPreviewContribution);

    bind(InternalBrowserWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: INTERNAL_BROWSER_ID, createWidget: () => ctx.container.get<InternalBrowserWidget>(InternalBrowserWidget) })).inSingletonScope();
    bindViewContribution(bind, InternalBrowserContribution);
    bind(FrontendApplicationContribution).toService(InternalBrowserContribution);
    bind(CommandContribution).toService(InternalBrowserContribution);
    bind(MenuContribution).toService(InternalBrowserContribution);

    bind(MarketplaceExtensionsModel).toSelf().inSingletonScope();
    rebind(VSXExtensionsModel).toService(MarketplaceExtensionsModel);
    rebind(VSXExtensionsSearchModel).to(MarketplaceSearchModel).inSingletonScope();
    bind(MarketplaceContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(MarketplaceContribution);
    bind(CommandContribution).toService(MarketplaceContribution);
    bind(MenuContribution).toService(MarketplaceContribution);
});
