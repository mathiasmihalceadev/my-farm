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
/** Crossfade speed between two maps' loops (full volume per second). */
const FADE_PER_SECOND = 0.6;

export type AudioMode = 'silent' | 'title' | 'game';

/** The loops of the map shown (from its mood in world.json / regions.json). */
export interface AudioMood {
  music?: string | undefined;
  ambDay?: string | undefined;
  ambNight?: string | undefined;
}

type Loops = { music: string; ambDay: string; ambNight: string };
const DEFAULT_MOOD: Loops = { music: MUSIC_KEY, ambDay: AMBIENCE_DAY_KEY, ambNight: AMBIENCE_NIGHT_KEY };

/**
 * Music and ambience for the whole game (lives across scenes). Loops start once the
 * browser unlocks audio (first click or key), as autoplay rules require. In the game each
 * map has its own music and ambience (the farm, the Codru, the cave); moving between maps
 * crossfades them. Music fades out at night; day ambience crossfades to the night one,
 * following the day/night tint.
 */
export class AudioDirector {
  private mode: AudioMode = 'silent';
  private night = 0;
  private music = 1;
  private mood: Loops = { ...DEFAULT_MOOD };
  /** Loops crossfading after a change of map (day/night changes apply at once). */
  private fading = new Set<string>();
  private loops: Partial<Record<string, Phaser.Sound.BaseSound>> = {};
  /** Current and target levels (0..1 before settings) of every loop. */
  private level: Record<string, number> = {};
  private target: Record<string, number> = {};
  private waiting = false;
  /** v0.4 stage 4: a boss fight's own music, played over the map's (at night too); null: none. */
  private boss: string | null = null;

  constructor(private readonly game: Phaser.Game) {}

  setMode(mode: AudioMode): void {
    this.mode = mode;
    if (mode !== 'game') {
      this.boss = null;
      this.night = 0;
      this.mood = { ...DEFAULT_MOOD };
    }
    this.ensureLoops();
    this.apply(true);
  }

  /** The map shown changed: its loops fade in, the others fade out (see `tick`). */
  setMood(mood: AudioMood): void {
    const next: Loops = { music: mood.music ?? DEFAULT_MOOD.music, ambDay: mood.ambDay ?? DEFAULT_MOOD.ambDay, ambNight: mood.ambNight ?? DEFAULT_MOOD.ambNight };
    if (next.music === this.mood.music && next.ambDay === this.mood.ambDay && next.ambNight === this.mood.ambNight) return;
    this.mood = next;
    this.ensureLoops();
    // every loop eases to its new level; `tick` ends each fade when it gets there
    for (const key of [...Object.keys(this.loops), next.music, next.ambDay, next.ambNight]) this.fading.add(key);
    this.apply();
  }

  /** A boss fight began (its music) or ended (null): its music crossfades with the map's. */
  setBossMusic(key: string | null): void {
    if (key === this.boss) return;
    const before = this.boss;
    this.boss = key;
    this.ensureLoops();
    for (const k of [before, key, this.mood.music]) if (k) this.fading.add(k);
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

  /** Re-applies volumes (after the effects volume changed); `now` also ends a crossfade. */
  apply(now = false): void {
    const day = 1 - this.night;
    const game = this.mode === 'game';
    const t: Record<string, number> = {};
    for (const key of Object.keys(this.loops)) t[key] = 0;
    const m = this.mood;
    t[m.music] = this.mode === 'title' ? 1 : game ? day : 0;
    if (game && this.boss) {
      t[m.music] = 0;
      t[this.boss] = 1;
    }
    if (game) {
      if (m.ambDay === m.ambNight) t[m.ambDay] = 1;
      else {
        t[m.ambDay] = Math.max(t[m.ambDay] ?? 0, day);
        t[m.ambNight] = Math.max(t[m.ambNight] ?? 0, this.night);
      }
    }
    this.target = t;
    for (const [key, goal] of Object.entries(t)) if (now || !this.fading.has(key)) this.level[key] = goal;
    this.push();
  }

  /** Moves loops toward their levels; called every frame by the world scene. */
  tick(deltaMs: number): void {
    const step = (FADE_PER_SECOND * deltaMs) / 1000;
    let changed = false;
    for (const [key, goal] of Object.entries(this.target)) {
      const cur = this.level[key] ?? 0;
      if (cur === goal) {
        this.fading.delete(key);
        continue;
      }
      this.level[key] = cur < goal ? Math.min(goal, cur + step) : Math.max(goal, cur - step);
      changed = true;
    }
    if (changed) this.push();
  }

  private push(): void {
    for (const [key, s] of Object.entries(this.loops)) {
      const music = key.startsWith('music_');
      const base = music ? this.music * MUSIC_LEVEL : effects * AMBIENCE_LEVEL;
      setLoopVolume(s, base * (this.level[key] ?? 0));
    }
  }

  private ensureLoops(): void {
    const sound = this.game.sound;
    if (sound.locked) {
      if (!this.waiting) {
        this.waiting = true;
        sound.once('unlocked', () => {
          this.waiting = false;
          this.ensureLoops();
          this.apply(true);
        });
      }
      return;
    }
    for (const key of [this.mood.music, this.mood.ambDay, this.mood.ambNight, ...(this.boss ? [this.boss] : [])]) {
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
