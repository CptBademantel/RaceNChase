import { withZones, type Track } from '../../shared/rules/track.ts';
import { send, state } from '../app.ts';
import { drawTrack } from '../board.ts';
import { el, sureButton } from '../dom.ts';
import { openEditor } from '../editor-page.ts';
import { askForBestRuns } from './best-runs.ts';
import { choice } from './choice.ts';

const trackList = el('div', { className: 'track-choices' });

export function updateTracks(): void {
  if (!state.tracks.some((t) => t.track.id === choice.track)) choice.track = state.tracks[0]?.track.id ?? '';
  trackList.replaceChildren(...state.tracks.map(({ track, yours }) => {
    const input = el('input', { type: 'radio', name: 'track', value: track.id, checked: track.id === choice.track });
    input.onchange = () => {
      choice.track = track.id;
      askForBestRuns();
    };
    const label = el('label', { className: 'track-choice' }, input, drawTrackThumb(withZones(track, choice.zones)), el('span', { textContent: track.name }));
    if (!yours) return label;
    const change = el('button', { type: 'button', className: 'quiet', textContent: 'Change', ariaLabel: `Change ${track.name}` });
    change.onclick = () => openEditor(track.id);
    const remove = sureButton('Delete', 'Really delete?', () => send({ type: 'deleteTrack', id: track.id }));
    remove.ariaLabel = `Delete ${track.name}`;
    return el('div', {}, label, el('div', { className: 'track-actions' }, change, remove));
  }));
  askForBestRuns();
}

function drawTrackThumb(track: Track): SVGSVGElement {
  const thumb = drawTrack(track);
  thumb.classList.add('thumb');
  thumb.ariaHidden = 'true';
  return thumb;
}

export function trackSection(): HTMLElement {
  updateTracks();
  const draw = el('button', { type: 'button', textContent: 'Draw your own track' });
  draw.onclick = () => openEditor('new');
  return el('fieldset', {}, el('legend', { textContent: 'Track' }), trackList, draw);
}
