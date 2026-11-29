import { injectable } from '@theia/core/shared/inversify';
import { ColorContribution } from '@theia/core/lib/browser/color-application-contribution';
import { ColorRegistry } from '@theia/core/lib/browser/color-registry';
import { Color } from '@theia/core/lib/common/color';

/**
 * Registers the ZeuIDE branded accent palette and applies it to a few highly
 * visible core UI colors so that both the light and the dark theme pick up the
 * ZeuIDE identity. New `zeuide.*` colors are also exposed for downstream use.
 */
@injectable()
export class ZeuIDEColorContribution implements ColorContribution {

    // ZeuIDE "Zeus bolt" accent — a vivid violet that reads well on both themes.
    protected readonly accentDark: Color = Color.rgba(124, 92, 246);   // #7C5CF6
    protected readonly accentLight: Color = Color.rgba(91, 60, 196);   // #5B3CC4
    protected readonly accentFg: Color = Color.rgba(255, 255, 255);    // #FFFFFF

    registerColors(colors: ColorRegistry): void {
        const black = Color.rgba(0, 0, 0);
        // Branded, namespaced colors other ZeuIDE extensions can reference.
        colors.register(
            {
                id: 'zeuide.accent',
                defaults: { dark: this.accentDark, light: this.accentLight, hc: this.accentDark },
                description: 'ZeuIDE primary accent color.'
            },
            {
                id: 'zeuide.accentForeground',
                defaults: { dark: this.accentFg, light: this.accentFg, hc: this.accentFg },
                description: 'Foreground color used on top of the ZeuIDE accent.'
            },
            // Apply the accent to visible core UI surfaces (works light + dark).
            {
                id: 'focusBorder',
                defaults: { dark: this.accentDark, light: this.accentLight, hc: this.accentDark },
                description: 'ZeuIDE accent applied to the global focus border.'
            },
            {
                id: 'statusBar.background',
                defaults: { dark: black, light: black, hc: black },
                description: 'Black background for the ZeuIDE status bar.'
            },
            {
                id: 'statusBar.noFolderBackground',
                defaults: { dark: black, light: black, hc: black },
                description: 'Black status bar background when no workspace is open.'
            },
            {
                id: 'statusBar.foreground',
                defaults: { dark: this.accentFg, light: this.accentFg, hc: this.accentFg },
                description: 'Readable foreground on the branded ZeuIDE status bar.'
            },
            {
                id: 'button.background',
                defaults: { dark: this.accentDark, light: this.accentLight, hc: this.accentDark },
                description: 'ZeuIDE accent applied to primary buttons.'
            }
        );
    }
}
