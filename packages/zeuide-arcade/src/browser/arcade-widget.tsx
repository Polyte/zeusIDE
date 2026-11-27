import * as React from '@theia/core/shared/react';
import { injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';

const SIZE = 20;
type Cell = { x: number; y: number };
type Direction = 'up' | 'down' | 'left' | 'right';
const vectors: Record<Direction, Cell> = {
    up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 }
};

@injectable()
export class ArcadeWidget extends ReactWidget {
    private snake: Cell[] = [{ x: 9, y: 10 }, { x: 8, y: 10 }, { x: 7, y: 10 }];
    private direction: Direction = 'right';
    private queued: Direction = 'right';
    private food: Cell = { x: 14, y: 10 };
    private score = 0;
    private best = 0;
    private playing = false;
    private timer: ReturnType<typeof setInterval> | undefined;
    private onKeyDown = (event: KeyboardEvent): void => {
        const keys: Record<string, Direction> = { ArrowUp: 'up', w: 'up', ArrowDown: 'down', s: 'down', ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right' };
        if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); this.playing ? this.pause() : this.start(); return; }
        const next = keys[event.key];
        if (!next || (vectors[next].x + vectors[this.direction].x === 0 && vectors[next].y + vectors[this.direction].y === 0)) { return; }
        event.preventDefault(); this.queued = next;
    };

    @postConstruct()
    protected init(): void {
        this.id = 'zeuide-arcade';
        this.title.label = 'Arcade';
        this.title.caption = 'Snake while your task runs';
        this.title.iconClass = 'codicon codicon-game';
        this.title.closable = true;
        this.node.tabIndex = 0;
        this.addClass('zeuide-arcade');
        this.node.addEventListener('keydown', this.onKeyDown);
        this.update();
    }

    protected onActivateRequest(message: Message): void { super.onActivateRequest(message); this.node.focus(); }
    protected onBeforeDetach(message: Message): void { super.onBeforeDetach(message); this.pause(); }
    dispose(): void { this.pause(); this.node.removeEventListener('keydown', this.onKeyDown); super.dispose(); }

    start(): void {
        if (this.score === 0 && this.snake.length === 3 && !this.playing) { /* resume current round */ }
        this.playing = true;
        if (this.timer) { clearInterval(this.timer); }
        this.timer = setInterval(() => this.step(), Math.max(65, 145 - this.score));
        this.update();
    }
    pause(): void { this.playing = false; if (this.timer) { clearInterval(this.timer); this.timer = undefined; } this.update(); }
    reset(): void {
        this.pause(); this.snake = [{ x: 9, y: 10 }, { x: 8, y: 10 }, { x: 7, y: 10 }];
        this.direction = 'right'; this.queued = 'right'; this.score = 0; this.food = { x: 14, y: 10 }; this.update();
    }
    private step(): void {
        this.direction = this.queued;
        const v = vectors[this.direction];
        const head = { x: this.snake[0].x + v.x, y: this.snake[0].y + v.y };
        const eating = head.x === this.food.x && head.y === this.food.y;
        if (head.x < 0 || head.y < 0 || head.x >= SIZE || head.y >= SIZE || this.snake.slice(0, eating ? undefined : -1).some(c => c.x === head.x && c.y === head.y)) {
            this.best = Math.max(this.best, this.score); this.pause(); return;
        }
        this.snake = [head, ...this.snake.slice(0, eating ? undefined : -1)];
        if (eating) {
            this.score += 10; this.best = Math.max(this.best, this.score);
            do { this.food = { x: Math.floor(Math.random() * SIZE), y: Math.floor(Math.random() * SIZE) }; }
            while (this.snake.some(c => c.x === this.food.x && c.y === this.food.y));
            if (this.timer) { clearInterval(this.timer); this.timer = setInterval(() => this.step(), Math.max(65, 145 - this.score)); }
        }
        this.update();
    }
    protected render(): React.ReactNode {
        const cells = new Map(this.snake.map((c, i) => [`${c.x}:${c.y}`, i]));
        return <div className="arcade-shell">
            <header className="arcade-header"><div><span className="arcade-kicker">ZEU ARCADE</span><h2>Snake</h2><p>Take a quick break while your process runs.</p></div><div className="arcade-scores"><span>SCORE <b>{this.score}</b></span><span>BEST <b>{this.best}</b></span></div></header>
            <div className="arcade-board" role="grid" aria-label="Snake game board">{Array.from({ length: SIZE * SIZE }, (_, i) => {
                const x = i % SIZE, y = Math.floor(i / SIZE), part = cells.get(`${x}:${y}`);
                return <div key={i} className={`arcade-cell${part === 0 ? ' head' : part !== undefined ? ' body' : x === this.food.x && y === this.food.y ? ' food' : ''}`} />;
            })}</div>
            <div className="arcade-controls"><button className="theia-button" onClick={() => this.playing ? this.pause() : this.start()}>{this.playing ? 'Pause' : this.score ? 'Resume' : 'Play'}</button><button className="theia-button secondary" onClick={() => this.reset()}>New game</button><span>Move: arrow keys or WASD · Space to pause</span></div>
            {!this.playing && this.score > 0 && <div className="arcade-overlay">Round paused <small>Press Space or Resume to continue</small></div>}
        </div>;
    }
}
