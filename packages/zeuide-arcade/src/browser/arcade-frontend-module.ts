import { ContainerModule } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution, WidgetFactory, bindViewContribution } from '@theia/core/lib/browser';
import { ArcadeContribution } from './arcade-contribution';
import { ArcadeWidget } from './arcade-widget';
import '../../src/browser/style/arcade.css';

export default new ContainerModule(bind => {
    bind(ArcadeWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: 'zeuide-arcade', createWidget: () => ctx.container.get<ArcadeWidget>(ArcadeWidget) })).inSingletonScope();
    bindViewContribution(bind, ArcadeContribution);
    bind(FrontendApplicationContribution).toService(ArcadeContribution);
});
