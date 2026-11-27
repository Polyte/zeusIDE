import { injectable, inject } from '@theia/core/shared/inversify';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { CommonMenus, FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core/lib/common';
import { TaskWatcher } from '@theia/task/lib/common/task-watcher';
import { ArcadeWidget } from './arcade-widget';

export const OpenArcadeCommand: Command = { id: 'zeuide.arcade.open', label: 'ZeuIDE: Play Snake' };

@injectable()
export class ArcadeContribution extends AbstractViewContribution<ArcadeWidget> implements FrontendApplicationContribution {
    @inject(TaskWatcher) protected readonly taskWatcher: TaskWatcher;
    private readonly pending = new Map<number, ReturnType<typeof setTimeout>>();
    private readonly activeTasks = new Set<number>();
    private openedAutomatically = false;

    constructor() {
        super({ widgetId: 'zeuide-arcade', widgetName: 'Arcade', defaultWidgetOptions: { area: 'right', rank: 700 }, toggleCommandId: OpenArcadeCommand.id, toggleKeybinding: 'ctrlcmd+alt+g' });
    }

    onStart(_app: FrontendApplication): void {
        this.taskWatcher.onDidStartTaskProcess(info => {
            this.activeTasks.add(info.taskId);
            const timer = setTimeout(() => {
                this.pending.delete(info.taskId);
                if (!this.activeTasks.has(info.taskId)) { return; }
                this.openedAutomatically = true;
                void this.openView({ activate: false, reveal: true }).then(widget => widget.start());
            }, 6000);
            this.pending.set(info.taskId, timer);
        });
        this.taskWatcher.onDidEndTaskProcess(event => this.finishTask(event.taskId));
        this.taskWatcher.onTaskExit(event => this.finishTask(event.taskId));
        this.taskWatcher.onBackgroundTaskEnded(event => this.finishTask(event.taskId));
    }

    private finishTask(taskId: number): void {
        this.activeTasks.delete(taskId);
        const timer = this.pending.get(taskId);
        if (timer) { clearTimeout(timer); this.pending.delete(taskId); }
        if (this.activeTasks.size === 0 && this.openedAutomatically) {
            this.openedAutomatically = false;
            const widget = this.tryGetWidget();
            if (widget?.isVisible) { widget.close(); }
        }
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(OpenArcadeCommand, { execute: () => this.openView({ activate: true, reveal: true }) });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.VIEW_VIEWS, { commandId: OpenArcadeCommand.id, label: 'Arcade: Snake' });
    }
}
