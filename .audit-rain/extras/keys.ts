/** Whether a key is meant for the control on the page that has the focus, and not for the car. */
export function isForPage({ target, code }: KeyboardEvent): boolean {
  const { tagName, type, isContentEditable } = (target ?? {}) as Partial<HTMLInputElement>;
  if (isContentEditable || tagName === 'SELECT' || tagName === 'TEXTAREA') return true;
  if (tagName === 'INPUT' && type !== 'checkbox') return true;
  // Buttons and checkboxes only need a few keys, so you can drive on after clicking one.
  return (tagName === 'BUTTON' || tagName === 'INPUT') && ['Space', 'Enter', 'Tab'].includes(code);
}

/** Leaves the shortcuts of the browser alone. Shift+Tab always moves the focus, to reach menus by keyboard. */
export const isShortcut = ({ ctrlKey, altKey, metaKey, shiftKey, code }: KeyboardEvent): boolean =>
  ctrlKey || altKey || metaKey || (code === 'Tab' && shiftKey);

/** Moves `now` towards `target` by at most `most`. Keys are on or off, so they are eased like a foot and a hand. */
export const towards = (now: number, target: number, most: number): number =>
  now + Math.max(-most, Math.min(most, target - now));
