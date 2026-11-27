import { injectable, inject } from '@theia/core/shared/inversify';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { CommonMenus, FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { PreferenceContribution, PreferenceSchema } from '@theia/core/lib/common/preferences/preference-schema';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { MessageService } from '@theia/core/lib/common/message-service';

export const GLASS_ENABLED = 'zeuide.appearance.transparent';
export const GLASS_INTENSITY = 'zeuide.appearance.transparency';
export const BACKGROUND_IMAGE = 'zeuide.appearance.backgroundImage';
export const PICK_BACKGROUND_COMMAND: Command = { id: 'zeuide.appearance.pickBackground', label: 'Choose IDE Background Image…' };
export const CLEAR_BACKGROUND_COMMAND: Command = { id: 'zeuide.appearance.clearBackground', label: 'Clear IDE Background Image' };

export const appearanceSchema: PreferenceSchema = {
    properties: {
        [GLASS_ENABLED]: { type: 'boolean', default: false, description: 'Show the desktop or a background image through the IDE. Seeing other windows behind ZeuIDE requires the Electron desktop app.' },
        [GLASS_INTENSITY]: { type: 'number', default: 28, minimum: 0, maximum: 85, description: 'Transparency intensity: 0 is opaque and 85 is highly transparent.' },
        [BACKGROUND_IMAGE]: { type: 'string', default: '', description: 'Background image data URL or HTTPS URL. Choose a local image from View → Appearance.' }
    }
};

@injectable()
export class AppearancePreferences implements PreferenceContribution {
    readonly schema = appearanceSchema;
}

@injectable()
export class AppearanceContribution implements FrontendApplicationContribution {
    @inject(PreferenceService) protected readonly preferences: PreferenceService;
    @inject(FileDialogService) protected readonly fileDialog: FileDialogService;
    @inject(FileService) protected readonly fileService: FileService;
    @inject(MessageService) protected readonly messages: MessageService;

    onStart(_app: FrontendApplication): void {
        this.apply();
        this.preferences.onPreferenceChanged(change => {
            if ([GLASS_ENABLED, GLASS_INTENSITY, BACKGROUND_IMAGE].includes(change.preferenceName)) { this.apply(); }
        });
    }

    protected apply(): void {
        const enabled = this.preferences.get<boolean>(GLASS_ENABLED, false);
        const intensity = Math.min(85, Math.max(0, this.preferences.get<number>(GLASS_INTENSITY, 28)));
        const image = this.preferences.get<string>(BACKGROUND_IMAGE, '').trim();
        const safeImage = /^(data:image\/(?:png|jpeg|webp|gif);base64,|https:\/\/)/i.test(image) ? image : '';
        document.documentElement.classList.toggle('zeuide-glass-enabled', enabled);
        document.documentElement.classList.toggle('zeuide-background-enabled', Boolean(safeImage));
        document.documentElement.style.setProperty('--zeuide-panel-opacity', enabled ? `${100 - intensity}%` : safeImage ? '82%' : '100%');
        document.documentElement.style.setProperty('--zeuide-glass-image', safeImage ? `url("${safeImage.replace(/["\\\n\r]/g, '')}")` : 'none');
        document.getElementById('zeuide-wallpaper')?.remove();
        if (safeImage) {
            const wallpaper = document.createElement('div');
            wallpaper.id = 'zeuide-wallpaper';
            document.body.prepend(wallpaper);
        }
    }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(PICK_BACKGROUND_COMMAND, { execute: () => this.pickBackground() });
        commands.registerCommand(CLEAR_BACKGROUND_COMMAND, { execute: () => this.preferences.set(BACKGROUND_IMAGE, '') });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(CommonMenus.VIEW_APPEARANCE_SUBMENU, { commandId: PICK_BACKGROUND_COMMAND.id, label: PICK_BACKGROUND_COMMAND.label, order: '8' });
        menus.registerMenuAction(CommonMenus.VIEW_APPEARANCE_SUBMENU, { commandId: CLEAR_BACKGROUND_COMMAND.id, label: CLEAR_BACKGROUND_COMMAND.label, order: '9' });
    }

    protected async pickBackground(): Promise<void> {
        const uri = await this.fileDialog.showOpenDialog({
            title: 'Choose an IDE background image', canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
            filters: { Images: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }
        });
        if (!uri) { return; }
        const content = await this.fileService.readFile(uri);
        if (content.value.byteLength > 3 * 1024 * 1024) {
            await this.messages.warn('Choose an IDE background image smaller than 3 MB.');
            return;
        }
        const ext = uri.path.ext.toLowerCase();
        const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/png';
        const bytes = content.value.buffer;
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) { binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length))); }
        await this.preferences.set(BACKGROUND_IMAGE, `data:${mime};base64,${btoa(binary)}`);
    }
}
