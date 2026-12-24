import type { TouchSetting } from '../settings';
import { TouchControls, type Translate } from './touchControls';

export { TouchControls } from './touchControls';
export { stickDirection } from './stick';
export type { MenuButton, StickState, TouchContext, TouchHandlers, TouchMode } from './touchControls';

let controls: TouchControls | null = null;

/** The on-screen controls, or null when this device plays with keyboard and mouse. */
export function getTouch(): TouchControls | null {
  return controls;
}

/** A touch screen without a mouse (phones, tablets). */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ?? 'ontouchstart' in window;
}

/** ?touch=1 or ?touch=0 (developer and test override), then the setting; auto follows the device. */
export function touchWanted(search: string, setting: TouchSetting, device = isTouchDevice()): boolean {
  const fromUrl = new URLSearchParams(search).get('touch');
  if (fromUrl === '1') return true;
  if (fromUrl === '0') return false;
  return setting === 'on' || (setting === 'auto' && device);
}

/** Shows or removes the controls (created once, on the page around the game). */
export function setTouchEnabled(on: boolean, t: Translate): TouchControls | null {
  if (on && !controls) controls = new TouchControls(document.body, t);
  else if (!on && controls) {
    controls.destroy();
    controls = null;
  }
  return controls;
}
