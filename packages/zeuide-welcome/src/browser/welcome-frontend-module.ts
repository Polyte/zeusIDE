import { ContainerModule } from '@theia/core/shared/inversify';
import { CommandContribution, MenuContribution } from '@theia/core/lib/common';
import { FrontendApplicationContribution, WidgetFactory, bindViewContribution } from '@theia/core/lib/browser';
import { WelcomeWidget, ZEUIDE_WELCOME_ID } from './welcome-widget';
import { WelcomeContribution } from './welcome-contribution';
import '../../src/browser/style/welcome.css';

export default new ContainerModule(bind => {
    bind(WelcomeWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: ZEUIDE_WELCOME_ID,
        createWidget: () => ctx.container.get<WelcomeWidget>(WelcomeWidget)
    })).inSingletonScope();
    bindViewContribution(bind, WelcomeContribution);
    bind(FrontendApplicationContribution).toService(WelcomeContribution);
    bind(CommandContribution).toService(WelcomeContribution);
    bind(MenuContribution).toService(WelcomeContribution);
});
