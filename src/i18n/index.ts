import en from './en.json';
import ro from './ro.json';

export type Lang = 'ro' | 'en';
export type I18nKey = keyof typeof ro;
export const LANGUAGES: Record<Lang, Record<I18nKey, string>> = { ro, en };
export const DEFAULT_LANG: Lang = 'ro';

export class I18n {
  /**
   * Playing by touch: a key with a `touch.` twin (`touch.notice.tasksHint`) reads the twin, so hints name
   * the on-screen buttons instead of keys and clicks. Shared by every holder of this instance.
   */
  static touch = false;

  constructor(public lang: Lang = DEFAULT_LANG) {}

  /** Translates a key, replacing `{name}` placeholders. Missing keys fall back to Romanian, then the key. */
  t(key: I18nKey, vars: Record<string, string | number> = {}): string {
    const k = I18n.touch && !key.startsWith('touch.') && `touch.${key}` in LANGUAGES[DEFAULT_LANG] ? (`touch.${key}` as I18nKey) : key;
    const text = LANGUAGES[this.lang][k] ?? LANGUAGES[DEFAULT_LANG][k] ?? k;
    return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
  }
}

function isLang(v: string | null | undefined): v is Lang {
  return v === 'ro' || v === 'en';
}

/**
 * Language from ?lang= (developer and test override), then the player's saved choice;
 * otherwise Romanian, whatever the browser locale.
 */
export function detectLanguage(search: string, stored: string | null | undefined): Lang {
  const fromUrl = new URLSearchParams(search).get('lang');
  if (isLang(fromUrl)) return fromUrl;
  if (isLang(stored)) return stored;
  return DEFAULT_LANG;
}
