import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from './game/config';
import { installIntegerScaling } from './game/scaling';
import { BootScene } from './game/scenes/BootScene';
import { TitleScene } from './game/scenes/TitleScene';
import { UIScene } from './game/scenes/UIScene';
import { WorldScene } from './game/scenes/WorldScene';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: '#0b0b1e',
  pixelArt: true,
  roundPixels: true,
  scale: { mode: Phaser.Scale.NONE },
  input: { keyboard: true, mouse: true },
  banner: false,
  scene: [BootScene, TitleScene, WorldScene, UIScene],
});

installIntegerScaling(game);

// The home-screen build plays offline and asks the browser to keep its saves (no-ops elsewhere).
if (import.meta.env.MODE === 'pwa' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
    void navigator.storage?.persist?.().catch(() => false);
  });
}
