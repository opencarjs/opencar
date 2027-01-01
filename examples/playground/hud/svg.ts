type Attributes = Readonly<Record<string, string | number>>;

export function svg<K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Attributes = {},
  ...children: readonly (Node | string)[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  element.append(...children);
  return element;
}

/** A point on a circle around the origin, with the angle in degrees clockwise from the top. */
export const polar = (angle: number, radius: number): readonly [x: number, y: number] => {
  const a = (angle * Math.PI) / 180;
  return [Math.sin(a) * radius, -Math.cos(a) * radius];
};

/** An arc around the origin, clockwise from one angle to the other. */
export function arc(from: number, to: number, radius: number): string {
  const [x0, y0] = polar(from, radius),
    [x1, y1] = polar(to, radius);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${radius} ${radius} 0 ${to - from > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
