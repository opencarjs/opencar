/** Makes an element with its properties and children in one go. */
export function make<K extends keyof HTMLElementTagNameMap>(
  name: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: readonly (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(name), properties);
  element.append(...children);
  return element;
}

/** Changes the text only if it is another one, which saves the browser a layout. */
export function write(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
