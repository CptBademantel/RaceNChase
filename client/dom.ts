type Child = Node | string | null | false;
type Props<T> = Partial<Omit<T, 'style' | 'dataset'>> & { style?: string };

/** Creates an element. Text always goes in as text, so player names can never become markup. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { style, ...rest } = props;
  if (style) node.setAttribute('style', style);
  Object.assign(node, rest);
  node.append(...children.filter((c) => c !== null && c !== false));
  return node;
}

export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number> = {},
  ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}
