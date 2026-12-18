import type Phaser from 'phaser';

/** Effects volume (settings), applied to every sound effect and ambience loop. */
let effects = 1;

export function setEffectsVolume(v: number): void {
  effects = Math.max(0, Math.min(1, v));
}

export function effectsVolume(): number {
  return effects;
}

/** Plays a sound effect if it was loaded; missing sounds are skipped silently. */
export function playSfx(scene: Phaser.Scene, key: string | undefined, volume = 0.5): void {
  if (!key || effects <= 0 || !scene.cache.audio.exists(key)) return;
  try {
    scene.sound.play(key, { volume: volume * effects });
  } catch {
    // Audio may be locked or unavailable; never break the game over a sound.
  }
}

/** Sets a looping sound's volume (BaseSound has no setter in the typings). */
export function setLoopVolume(sound: Phaser.Sound.BaseSound | null | undefined, volume: number): void {
  if (!sound) return;
  const s = sound as unknown as { volume?: number; setVolume?: (v: number) => unknown };
  if (typeof s.setVolume === 'function' && Math.abs((s.volume ?? -1) - volume) > 0.001) s.setVolume(volume);
}

export const MUSIC_KEY = 'music_farm';
export const AMBIENCE_DAY_KEY = 'amb_day';
export const AMBIENCE_NIGHT_KEY = 'amb_night';
/** Base levels at 100% in the settings: music and ambience sit under the effects. */
const MUSIC_LEVEL = 0.45;
const AMBIENCE_LEVEL = 0.35;

export type AudioMode = 'silent' | 'title' | 'game';

/**
 * Music and ambience for the whole game (lives across scenes). Loops start once the
 * browser unlocks audio (first click or key), as autoplay rules require. In the game the
 * farm theme plays by day and fades out at night; birds by day crossfade to crickets at
 * night, following the day/night tint.
 */
export class AudioDirector {
  private mode: AudioMode = 'silent';
  private night = 0;
  private music = 1;
  private loops: Partial<Record<string, Phaser.Sound.BaseSound>> = {};
  private waiting = false;

  constructor(private readonly game: Phaser.Game) {}

  setMode(mode: AudioMode): void {
    this.mode = mode;
    if (mode !== 'game') this.night = 0;
    this.ensureLoops();
    this.apply();
  }

  setMusicVolume(v: number): void {
    this.music = Math.max(0, Math.min(1, v));
    this.apply();
  }

  /** Darkness 0..1 from the day/night tint. */
  setNight(night: number): void {
    if (Math.abs(night - this.night) < 0.005) return;
    this.night = night;
    this.apply();
  }

  /** Re-applies volumes (after the effects volume changed). */
  apply(): void {
    const day = 1 - this.night;
    const game = this.mode === 'game';
    setLoopVolume(this.loops[MUSIC_KEY], this.music * MUSIC_LEVEL * (this.mode === 'title' ? 1 : game ? day : 0));
    setLoopVolume(this.loops[AMBIENCE_DAY_KEY], game ? effects * AMBIENCE_LEVEL * day : 0);
    setLoopVolume(this.loops[AMBIENCE_NIGHT_KEY], game ? effects * AMBIENCE_LEVEL * this.night : 0);
  }

  private ensureLoops(): void {
    const sound = this.game.sound;
    if (sound.locked) {
      if (!this.waiting) {
        this.waiting = true;
        sound.once('unlocked', () => {
          this.waiting = false;
          this.ensureLoops();
          this.apply();
        });
      }
      return;
    }
    for (const key of [MUSIC_KEY, AMBIENCE_DAY_KEY, AMBIENCE_NIGHT_KEY]) {
      if (this.loops[key] || !this.game.cache.audio.exists(key)) continue;
      try {
        const s = sound.add(key, { loop: true, volume: 0 });
        s.play();
        this.loops[key] = s;
      } catch {
        // No audio device: stay silent.
      }
    }
  }
}
