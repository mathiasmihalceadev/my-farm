import type Phaser from 'phaser';

/** Plays a sound effect if it was loaded; missing sounds are skipped silently. */
export function playSfx(scene: Phaser.Scene, key: string | undefined, volume = 0.5): void {
  if (!key || !scene.cache.audio.exists(key)) return;
  try {
    scene.sound.play(key, { volume });
  } catch {
    // Audio may be locked or unavailable; never break the game over a sound.
  }
}
