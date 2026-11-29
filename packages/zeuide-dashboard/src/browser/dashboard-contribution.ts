/**
 * View contribution for the ZeuIDE Developer Dashboard. Opens the dashboard in
 * the main editor area via an "Open Developer Dashboard" command (also in the
 * View menu, keybinding Ctrl+Alt+D / Cmd+Alt+D).
 */

import { injectable } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { Command } from '@theia/core/lib/common';
import { DashboardWidget, DASHBOARD_WIDGET_ID } from './dashboard-widget';

export const OpenDashboardCommand: Command = {
    id: 'zeuide.dashboard.open',
    label: 'View: Open Developer Dashboard',
};

@injectable()
export class DashboardViewContribution extends AbstractViewContribution<DashboardWidget> {

    constructor() {
        super({
            widgetId: DASHBOARD_WIDGET_ID,
            widgetName: 'Developer Dashboard',
            defaultWidgetOptions: { area: 'main' },
            toggleCommandId: OpenDashboardCommand.id,
            toggleKeybinding: 'ctrlcmd+alt+d',
        });
    }
}
