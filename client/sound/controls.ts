import type { Sound } from '../../shared/protocol.ts';
import { el } from '../dom.ts';
import { currentSound } from './levels.ts';
import { playCues, updateLevels } from './player.ts';

const PARTS = [
  { id: 'effects', label: 'Sound effects' },
  { id: 'music', label: 'Music' },
] as const;

/** The controls on the page, to bring them up to date when the account has other levels. */
let shown: { readonly on: HTMLInputElement; readonly volume: HTMLInputElement; readonly id: keyof Sound }[] = [];

export function showSound(sound: Sound): void {
  for (const { on, volume, id } of shown) {
    on.checked = sound[id].on;
    volume.value = String(sound[id].volume);
  }
  updateLevels(sound);
}

/** A switch and a volume for the effects, and the same for the music. */
export function soundSetting(onChoose: (sound: Sound) => void): HTMLElement {
  const sound = currentSound();
  shown = PARTS.map(({ id, label }) => ({
    id,
    on: el('input', { type: 'checkbox', checked: sound[id].on, ariaLabel: label }),
    volume: el('input', { type: 'range', min: '0', max: '100', step: '5', value: String(sound[id].volume), ariaLabel: `${label}, volume` }),
  }));
  const chosen = (): Sound => {
    const [effects, music] = shown.map(({ on, volume }) => ({ on: on.checked, volume: Number(volume.value) }));
    return { effects: effects!, music: music! };
  };
  const choose = (id: keyof Sound): void => {
    onChoose(chosen());
    // Lets everybody hear how loud the effects are now.
    if (id === 'effects') playCues([{ type: 'lap', side: 0, own: true }]);
  };
  return el('div', { className: 'sound-levels' }, ...shown.map(({ id, on, volume }, i) => {
    on.onchange = () => choose(id);
    volume.oninput = () => {
      // Whoever moves the volume wants to hear something.
      on.checked = true;
      updateLevels(chosen());
    };
    volume.onchange = () => choose(id);
    return el('div', { className: 'sound-level' }, el('label', {}, on, PARTS[i]!.label), volume);
  }));
}
