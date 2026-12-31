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

/** A button for something that cannot be taken back: the first press asks, the second does it. */
export function sureButton(text: string, question: string, onSure: () => void): HTMLButtonElement {
  const button = el('button', { type: 'button', className: 'quiet', textContent: text });
  button.onclick = () => {
    if (button.classList.contains('sure')) {
      button.classList.remove('sure');
      button.textContent = text;
      return onSure();
    }
    button.classList.add('sure');
    button.textContent = question;
    setTimeout(() => {
      button.classList.remove('sure');
      button.textContent = text;
    }, 4000);
  };
  return button;
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Whether a key was pressed in the settings menu or while a window is open. Such keys are not for the page. */
export const isForWindow = (event: KeyboardEvent): boolean =>
  document.querySelector('dialog[open]') !== null || (event.target instanceof Element && event.target.closest('[popover]') !== null);
