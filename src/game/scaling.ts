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
  let lastRatio = 0;
  const apply = () => {
    // Zoom in device pixels: a phone with 3 device pixels per CSS pixel gets a 3x sharper canvas that
    // fills its screen, shown at CSS size (canvas pixels / ratio). A ratio of 1 behaves as before.
    const ratio = deviceRatio();
    const zoom = integerZoom(window.innerWidth * ratio, window.innerHeight * ratio);
    if (game.registry.get(REG.zoom) === zoom && game.scale.width === GAME_WIDTH * zoom && ratio === lastRatio) return;
    lastRatio = ratio;
    game.scale.resize(GAME_WIDTH * zoom, GAME_HEIGHT * zoom);
    game.scale.setZoom(1 / ratio);
    game.registry.set(REG.zoom, zoom);
  };
  window.addEventListener('resize', apply);
  // iOS reports the new size a moment after turning the phone
  window.addEventListener('orientationchange', () => setTimeout(apply, 250));
  apply();
}

/**
 * Device pixels per CSS pixel, kept whole (a fractional ratio would blur the pixel art) and at most 3.
 * A desktop browser zoomed to 125% reports 1.25: that stays 1, as before.
 */
export function deviceRatio(): number {
  const r = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  return Math.max(1, Math.min(3, Math.floor(r)));
}

/**
 * Camera bounds for a map of `width` x `height` px: the map itself, or, on an axis where the map is
 * smaller than the screen (a small interior), a screen-sized span centred on the map.
 */
export function cameraBounds(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const span = (size: number, screen: number) => (size >= screen ? { at: 0, size } : { at: Math.round((size - screen) / 2), size: screen });
  const h = span(width, GAME_WIDTH);
  const v = span(height, GAME_HEIGHT);
  return { x: h.at, y: v.at, width: h.size, height: v.size };
}

/**
 * Keeps a scene's main camera zoomed to the integer scale. With `center` (the default) it also shows the
 * logical screen 0..GAME_WIDTH x 0..GAME_HEIGHT (UI, title); a scene whose camera follows something passes false.
 */
export function followZoom(scene: Phaser.Scene, onChange?: (zoom: number) => void, center = true): void {
  const update = () => {
    const zoom = (scene.registry.get(REG.zoom) as number | undefined) ?? 1;
    const cam = scene.cameras.main;
    cam.setSize(GAME_WIDTH * zoom, GAME_HEIGHT * zoom);
    cam.setZoom(zoom);
    if (center) cam.centerOn(GAME_WIDTH / 2, GAME_HEIGHT / 2);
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
