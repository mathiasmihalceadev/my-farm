import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import ro from '../../src/i18n/ro.json';
import { loadContent } from '../../src/content';
import { detectLanguage, I18n } from '../../src/i18n';

describe('i18n', () => {
  it('ro and en have exactly the same keys, all non-empty', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ro).sort());
    for (const v of [...Object.values(en), ...Object.values(ro)]) expect(v.trim()).not.toBe('');
  });

  it('every item has a name in both languages', () => {
    for (const id of loadContent().items.keys()) {
      expect(ro).toHaveProperty([`items.${id}`]);
      expect(en).toHaveProperty([`items.${id}`]);
    }
  });

  it('replaces placeholders', () => {
    expect(new I18n('en').t('hud.day', { weekday: 'Monday', day: 3 })).toBe('Monday, day 3');
    expect(new I18n('ro').t('debug.speed', { scale: 5 })).toBe('Viteza timpului: ×5');
  });

  it('takes the language from the url, then the saved choice, else Romanian (never the browser locale)', () => {
    expect(detectLanguage('?lang=en', 'ro')).toBe('en');
    expect(detectLanguage('', 'en')).toBe('en');
    expect(detectLanguage('', null)).toBe('ro');
    expect(detectLanguage('?lang=de', undefined)).toBe('ro');
  });
});
