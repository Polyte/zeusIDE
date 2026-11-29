import { ContainerModule, injectable } from '@theia/core/shared/inversify';
import { ElectronMainApplication } from '@theia/core/lib/electron-main/electron-main-application';
import { BrowserWindow, Rectangle, screen } from 'electron';

@injectable()
class ZeuIDESplashApplication extends ElectronMainApplication {
    protected override async determineSplashScreenBounds(mainWindow: Rectangle): Promise<Rectangle> {
        return screen.getDisplayMatching(mainWindow).bounds;
    }

    protected override async configureAndShowSplashScreen(mainWindow: BrowserWindow): Promise<BrowserWindow> {
        const splash = await super.configureAndShowSplashScreen(mainWindow);
        if (process.platform === 'darwin') {
            // A regular macOS window is constrained to the menu bar and Dock work area.
            splash.setSimpleFullScreen(true);
        }
        splash.setIgnoreMouseEvents(true);
        return splash;
    }
}

export default new ContainerModule((_bind, _unbind, _isBound, rebind) => {
    rebind(ElectronMainApplication).to(ZeuIDESplashApplication).inSingletonScope();
});
