import { el } from './dom.ts';

export interface CardOptions {
  readonly kind: 'radio' | 'checkbox';
  readonly group: string;
  readonly value: string;
  readonly title: string;
  readonly picture: Element;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly locked?: boolean;
  /** What comes below the name. */
  readonly details: readonly (Node | null | false)[];
  readonly onPick: (checked: boolean) => void;
}

/** One thing to pick in the garage: a picture, a name and what there is to know about it. */
export function garageCard({ kind, group, value, title, picture, checked, disabled, locked, details, onPick }: CardOptions): HTMLElement {
  const input = el('input', { type: kind, name: group, value, checked, disabled });
  input.onchange = () => onPick(input.checked);
  return el('label', { className: `garage-item${locked ? ' locked' : ''}${disabled && !locked ? ' unfit' : ''}` }, input, picture,
    el('span', { className: 'garage-text' }, el('strong', { textContent: title }), ...details));
}
