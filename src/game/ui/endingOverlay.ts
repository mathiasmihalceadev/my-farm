import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { LIGHT_INK } from './widgets';
import type { UiKit } from './slotGrid';

/** Seconds a line stays before the next comes by itself. */
const LINE_SECONDS = 5;

/**
 * The words of v0.4's ending (stage 6): black bars close in from the top and bottom like a film, the title,
 * then the lines one at a time (click or Space for the next; each moves on by itself after a while). The world
 * scene moves the camera and the people under it; `done` runs after the last line.
 */
export class EndingOverlay {
  private root: Phaser.GameObjects.Container | null = null;
  private line: Phaser.GameObjects.Text | null = null;
  private lines: string[] = [];
  private at = -1;
  private timer: Phaser.Time.TimerEvent | undefined;
  private done: (() => void) | null = null;
  private keyOff: (() => void) | null = null;

  constructor(private readonly kit: UiKit) {
    kit.target('ending.next', () => (this.root ? { x: 0, y: 0, w: GAME_WIDTH, h: GAME_HEIGHT } : null));
  }

  get isOpen(): boolean {
    return !!this.root;
  }

  /** Shows the title and the lines; `done` runs once they have all been read (or skipped through). */
  play(title: string, lines: string[], hint: string, done: () => void): void {
    this.close();
    const s = this.kit.scene;
    const bar = 46;
    const top = s.add.rectangle(0, -bar, GAME_WIDTH, bar, 0x000000, 1).setOrigin(0);
    const bottom = s.add.rectangle(0, GAME_HEIGHT, GAME_WIDTH, bar, 0x000000, 1).setOrigin(0);
    s.tweens.add({ targets: top, y: 0, duration: 900, ease: 'Sine.easeOut' });
    s.tweens.add({ targets: bottom, y: GAME_HEIGHT - bar, duration: 900, ease: 'Sine.easeOut' });
    const head = this.kit.text(GAME_WIDTH / 2, bar / 2, title, 11, LIGHT_INK).setOrigin(0.5).setAlpha(0);
    s.tweens.add({ targets: head, alpha: 1, delay: 700, duration: 900 });
    this.line = this.kit.text(GAME_WIDTH / 2, GAME_HEIGHT - bar / 2 - 2, '', 8, LIGHT_INK).setOrigin(0.5).setAlign('center').setWordWrapWidth(GAME_WIDTH - 60);
    const tip = this.kit.text(GAME_WIDTH - 6, GAME_HEIGHT - 4, hint, 6, '#9a9488').setOrigin(1, 1);
    this.root = s.add.container(0, 0, [top, bottom, head, this.line, tip]).setDepth(200);
    this.lines = lines;
    this.at = -1;
    this.done = done;
    const next = () => this.next();
    s.input.on('pointerdown', next);
    const space = s.input.keyboard?.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    space?.on('down', next);
    this.keyOff = () => {
      s.input.off('pointerdown', next);
      space?.off('down', next);
    };
    s.time.delayedCall(1500, () => this.root && this.at < 0 && this.next());
  }

  /** The next line (the first, if none is shown yet); after the last, the end. */
  next(): void {
    if (!this.root || !this.line) return;
    this.timer?.remove();
    this.at++;
    if (this.at >= this.lines.length) {
      const done = this.done;
      this.close();
      done?.();
      return;
    }
    const t = this.line;
    t.setText(this.lines[this.at]!).setAlpha(0);
    this.kit.scene.tweens.add({ targets: t, alpha: 1, duration: 600 });
    this.timer = this.kit.scene.time.delayedCall(LINE_SECONDS * 1000, () => this.next());
  }

  close(): void {
    this.timer?.remove();
    this.timer = undefined;
    this.keyOff?.();
    this.keyOff = null;
    this.root?.destroy(true);
    this.root = null;
    this.line = null;
    this.done = null;
  }
}
