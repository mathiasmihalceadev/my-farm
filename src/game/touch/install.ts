import { I18n, type I18nKey } from '../../i18n';
import type { SettingsStore } from '../settings';
import { setTouchEnabled, touchWanted } from './index';

/**
 * Shows the on-screen controls when the device or the setting wants them, and keeps them in step with the
 * setting and the language. With them on, texts that name keys and clicks read their touch twins.
 */
export function installTouch(settings: SettingsStore, i18n: I18n): void {
  const t = (key: string) => i18n.t(key as I18nKey);
  const apply = () => {
    const on = touchWanted(location.search, settings.value.touch);
    I18n.touch = on;
    document.documentElement.classList.toggle('touch', on);
    setTouchEnabled(on, t)?.setTranslate(t);
    rotateNotice(t('touch.rotate'));
  };
  settings.onChange((_s, changed) => {
    if (changed.includes('touch') || changed.includes('lang')) apply();
  });
  apply();
}

/** Held upright, a touch screen asks to be turned (the page's style shows it only then). */
function rotateNotice(text: string): void {
  let el = document.getElementById('rotate');
  if (!el) {
    el = document.createElement('div');
    el.id = 'rotate';
    document.body.appendChild(el);
  }
  el.textContent = text;
}
