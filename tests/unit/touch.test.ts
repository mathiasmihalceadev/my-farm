import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import ro from '../../src/i18n/ro.json';
import { I18n } from '../../src/i18n';
import { DEFAULT_SETTINGS, loadSettings, SETTINGS_KEY } from '../../src/game/settings';
import { stickDirection } from '../../src/game/touch/stick';
import { touchWanted } from '../../src/game/touch';
import { deviceRatio, integerZoom } from '../../src/game/scaling';

describe('touch play', () => {
  it('shows the controls on touch screens, or as the setting or ?touch= says', () => {
    expect(touchWanted('', 'auto', true)).toBe(true);
    expect(touchWanted('', 'auto', false)).toBe(false);
    expect(touchWanted('', 'on', false)).toBe(true);
    expect(touchWanted('', 'off', true)).toBe(false);
    expect(touchWanted('?touch=1', 'off', false)).toBe(true);
    expect(touchWanted('?touch=0', 'on', true)).toBe(false);
  });

  it('turns a stick deflection into one of 16 walking directions at full pace', () => {
    expect(stickDirection({ x: 0.5, y: 0 })).toEqual({ x: 1, y: 0 });
    expect(stickDirection({ x: 0, y: -0.3 })).toEqual({ x: 0, y: -1 });
    const d = stickDirection({ x: 0.6, y: 0.62 });
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1, 2);
    expect(d.x).toBeCloseTo(Math.SQRT1_2, 2);
    // a slight tilt stays on the nearest of the 16 ways (no command per frame for a wobbling thumb)
    expect(stickDirection({ x: 1, y: 0.05 })).toEqual({ x: 1, y: 0 });
  });

  it('reads the touch twin of a text when playing by touch, the text itself otherwise', () => {
    const i18n = new I18n('en');
    try {
      expect(i18n.t('notice.tasksHint')).toBe(en['notice.tasksHint']);
      I18n.touch = true;
      expect(i18n.t('notice.tasksHint')).toBe(en['touch.notice.tasksHint']);
      // a text with no twin stays as it is
      expect(i18n.t('hud.energy')).toBe(en['hud.energy']);
      expect(new I18n('ro').t('notice.pageFound', { title: 'X' })).toContain('Atinge Jurnal');
    } finally {
      I18n.touch = false;
    }
  });

  it('every touch twin stands for a real text, with the same placeholders', () => {
    const own = /^touch\.(button|rotate|guide\.cap)\b/;
    for (const key of Object.keys(ro).filter((k) => k.startsWith('touch.') && !own.test(k))) {
      const base = key.slice('touch.'.length) as keyof typeof ro;
      expect(ro, key).toHaveProperty([base]);
      const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      expect(vars(ro[key as keyof typeof ro]), key).toEqual(vars(ro[base]));
      expect(vars(en[key as keyof typeof en]), key).toEqual(vars(en[base]));
    }
  });

  it('remembers the on-screen controls setting, auto by default', () => {
    const store = (v: object) => ({ getItem: (k: string) => (k === SETTINGS_KEY ? JSON.stringify(v) : null), setItem: () => undefined });
    expect(DEFAULT_SETTINGS.touch).toBe('auto');
    expect(loadSettings(store({ touch: 'off' })).touch).toBe('off');
    expect(loadSettings(store({ touch: 'sideways' })).touch).toBe('auto');
    expect(loadSettings(store({ music: 0.5 })).touch).toBe('auto');
  });

  it('scales by whole device pixels: an iPhone sideways gets 4 device pixels per game pixel', () => {
    // 852 x 393 CSS px at 3 device pixels each
    expect(integerZoom(852 * 3, 393 * 3)).toBe(4);
    // outside a browser the ratio is 1
    expect(deviceRatio()).toBe(1);
  });
});
