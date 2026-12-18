import en from './en.json';
import ro from './ro.json';

export type Lang = 'ro' | 'en';
export type I18nKey = keyof typeof ro;
export const LANGUAGES: Record<Lang, Record<I18nKey, string>> = { ro, en };
export const DEFAULT_LANG: Lang = 'ro';
const STORAGE_KEY = 'my-farm.lang';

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

/** Language from ?lang=, then saved choice, then the browser, defaulting to Romanian. */
export function detectLanguage(search: string, stored: string | null, browser: string | undefined): Lang {
  const fromUrl = new URLSearchParams(search).get('lang');
  if (isLang(fromUrl)) return fromUrl;
  if (isLang(stored)) return stored;
  if (browser?.toLowerCase().startsWith('en')) return 'en';
  return DEFAULT_LANG;
}

export function browserLanguage(): Lang {
  let stored: string | null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    stored = null;
  }
  return detectLanguage(location.search, stored, navigator.language);
}
