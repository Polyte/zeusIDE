import { ContainerModule } from '@theia/core/shared/inversify';
import { CommandContribution, MenuContribution } from '@theia/core/lib/common';
import { FrontendApplicationContribution, WidgetFactory, bindViewContribution } from '@theia/core/lib/browser';
import { PreferenceContribution } from '@theia/core/lib/common/preferences/preference-schema';
import { AppearancePreferences, AppearanceContribution } from './appearance';
import { HtmlPreviewWidget, HTML_PREVIEW_ID } from './html-preview-widget';
import { HTMLPreviewContribution } from './html-preview-contribution';
import { MarketplaceContribution } from './marketplace-contribution';
import '../../src/browser/style/experience.css';

export default new ContainerModule(bind => {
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

    bind(MarketplaceContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(MarketplaceContribution);
    bind(MenuContribution).toService(MarketplaceContribution);
});
