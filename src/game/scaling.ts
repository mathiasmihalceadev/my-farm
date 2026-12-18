import type Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH, REG } from './config';

/** Largest whole-number zoom that fits the window (at least 1). */
export function integerZoom(width: number, height: number): number {
  return Math.max(1, Math.floor(Math.min(width / GAME_WIDTH, height / GAME_HEIGHT)));
}

/**
 * Pixel-perfect integer scaling: the canvas is GAME_WIDTH*zoom by GAME_HEIGHT*zoom,
 * cameras zoom by the same integer, and the page letterboxes the rest.
 * Rendering at full size (instead of CSS-stretching a small canvas) keeps text crisp.
 */
export function installIntegerScaling(game: Phaser.Game): void {
  const apply = () => {
    const zoom = integerZoom(window.innerWidth, window.innerHeight);
    if (game.registry.get(REG.zoom) === zoom && game.scale.width === GAME_WIDTH * zoom) return;
    game.scale.resize(GAME_WIDTH * zoom, GAME_HEIGHT * zoom);
    game.registry.set(REG.zoom, zoom);
  };
  window.addEventListener('resize', apply);
  apply();
}

/** Keeps a scene's main camera zoomed to the integer scale and centred on the logical screen. */
export function followZoom(scene: Phaser.Scene, onChange?: (zoom: number) => void): void {
  const update = () => {
    const zoom = (scene.registry.get(REG.zoom) as number | undefined) ?? 1;
    const cam = scene.cameras.main;
    cam.setSize(GAME_WIDTH * zoom, GAME_HEIGHT * zoom);
    cam.setZoom(zoom);
    cam.centerOn(GAME_WIDTH / 2, GAME_HEIGHT / 2);
    onChange?.(zoom);
  };
  const handler = (_parent: unknown, key: string) => {
    if (key === REG.zoom) update();
  };
  scene.registry.events.on('changedata', handler);
  scene.registry.events.on('setdata', handler);
  scene.events.once('shutdown', () => {
    scene.registry.events.off('changedata', handler);
    scene.registry.events.off('setdata', handler);
  });
  update();
}
