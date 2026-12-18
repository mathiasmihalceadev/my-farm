import en from './en.json';
import ro from './ro.json';

export type Lang = 'ro' | 'en';
export type I18nKey = keyof typeof ro;
export const LANGUAGES: Record<Lang, Record<I18nKey, string>> = { ro, en };
export const DEFAULT_LANG: Lang = 'ro';

export class I18n {
  constructor(public lang: Lang = DEFAULT_LANG) {}

  /** Translates a key, replacing `{name}` placeholders. Missing keys fall back to Romanian, then the key. */
  t(key: I18nKey, vars: Record<string, string | number> = {}): string {
    const text = LANGUAGES[this.lang][key] ?? LANGUAGES[DEFAULT_LANG][key] ?? key;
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
