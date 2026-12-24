import { z } from 'zod';
import { DEFAULT_LANG, type Lang } from '../i18n';

/** Player preferences, stored per browser (not in the save: they belong to the player, not the farm). */
export interface Settings {
  /** 0..1 */
  music: number;
  /** 0..1, all sound effects and ambience. */
  sfx: number;
  /** Enter fullscreen on the first click (browsers only allow it after a user gesture). */
  fullscreen: boolean;
  lang: Lang;
  /** v0.4 onboarding: the first-use tutorials' card (tips) shows. */
  tips: boolean;
  /** On-screen touch controls: shown on touch screens (auto), always, or never. */
  touch: TouchSetting;
}

export type TouchSetting = 'auto' | 'on' | 'off';

export const SETTINGS_KEY = 'my-farm.settings';
/** Stage 1-4 stored only the language here. */
const LEGACY_LANG_KEY = 'my-farm.lang';
export const VOLUME_STEP = 0.1;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({ music: 0.6, sfx: 0.8, fullscreen: false, lang: DEFAULT_LANG, tips: true, touch: 'auto' });

const volume = z.number().catch(-1);
const SettingsSchema = z.object({
  music: volume,
  sfx: volume,
  fullscreen: z.boolean().catch(DEFAULT_SETTINGS.fullscreen),
  lang: z.enum(['ro', 'en']).catch(DEFAULT_SETTINGS.lang),
  tips: z.boolean().catch(DEFAULT_SETTINGS.tips),
  touch: z.enum(['auto', 'on', 'off']).catch(DEFAULT_SETTINGS.touch),
});

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Rounds to the volume step and clamps to 0..1; invalid values give the default. */
export function clampVolume(v: number, fallback: number): number {
  if (!Number.isFinite(v) || v < 0) return fallback;
  const steps = Math.round(1 / VOLUME_STEP);
  return Math.min(1, Math.round(v * steps) / steps);
}

/** Reads the settings; anything missing or broken falls back to the defaults (Romanian, whatever the browser locale). */
export function loadSettings(storage: Store | null): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  try {
    const raw = storage?.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = SettingsSchema.partial().safeParse(JSON.parse(raw));
      if (parsed.success) {
        const p = parsed.data;
        out.music = clampVolume(p.music ?? -1, DEFAULT_SETTINGS.music);
        out.sfx = clampVolume(p.sfx ?? -1, DEFAULT_SETTINGS.sfx);
        if (p.fullscreen !== undefined) out.fullscreen = p.fullscreen;
        if (p.lang) out.lang = p.lang;
        if (p.tips !== undefined) out.tips = p.tips;
        if (p.touch) out.touch = p.touch;
      }
    } else {
      const legacy = storage?.getItem(LEGACY_LANG_KEY);
      if (legacy === 'ro' || legacy === 'en') out.lang = legacy;
    }
  } catch {
    // Storage blocked or corrupt: defaults.
  }
  return out;
}

/** Writes the settings. Returns false if the browser refused (private mode, quota). */
export function saveSettings(storage: Store | null, settings: Settings): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** localStorage if the browser allows it. */
export function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The live settings shared by every scene: changes are stored and announced to listeners. */
export class SettingsStore {
  private listeners = new Set<(s: Settings, changed: (keyof Settings)[]) => void>();

  constructor(
    private current: Settings,
    private readonly storage: Store | null,
  ) {}

  get value(): Readonly<Settings> {
    return this.current;
  }

  update(patch: Partial<Settings>): void {
    const next = { ...this.current, ...patch };
    next.music = clampVolume(next.music, this.current.music);
    next.sfx = clampVolume(next.sfx, this.current.sfx);
    const changed = (Object.keys(next) as (keyof Settings)[]).filter((k) => next[k] !== this.current[k]);
    if (changed.length === 0) return;
    this.current = next;
    saveSettings(this.storage, next);
    for (const l of [...this.listeners]) l(next, changed);
  }

  /** Returns an unsubscribe function. */
  onChange(listener: (s: Settings, changed: (keyof Settings)[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
