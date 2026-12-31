import { EDITOR } from './address.ts';
import { account, page, send, showNotice, state } from './app.ts';
import { isForWindow } from './dom.ts';
import { Editor, forgetDrawing } from './editor.ts';
import { goHome } from './navigation.ts';

let editor: Editor | null = null;

let saves = 0;
/** What was on the paper at each save that the server has not answered yet. */
const saving = new Map<number, string>();

export function showEditor(): void {
  // Coming back online must not throw away what is on the paper.
  if (editor?.paper.isConnected) return;
  const id = location.hash.slice(EDITOR.length);
  const track = state.tracks.find((t) => t.yours && t.track.id === id)?.track ?? null;
  if (id !== 'new' && !track) return goHome();
  state.race = null;
  state.raceState = null;
  state.board = null;
  document.title = 'Draw a track';
  editor = new Editor(track, {
    onSave: (id, draft) => {
      if (!account.me) return account.offer('You need an account to save a track. Your drawing stays on the paper.');
      const save = ++saves;
      saving.set(save, editor!.snapshot);
      if (send({ type: 'saveTrack', id, draft, save })) return;
      saving.delete(save);
      showNotice('The server is out of reach. Your drawing is kept on this device.');
    },
    onClose: goHome,
  });
  page.className = 'page race';
  page.replaceChildren(editor.paper, editor.tools);
}

/** Leaves the editor when the server has all of the drawing. Whatever was changed after the click on "Save" stays. */
export function trackSaved(save: number | undefined): void {
  const saved = saving.get(save ?? 0) ?? '';
  saving.delete(save ?? 0);
  if (editor?.paper.isConnected && editor.snapshot !== saved) {
    return showNotice(location.hash === `${EDITOR}new`
      ? 'Your track is saved as it was when you clicked. Your changes since then are still here, and saving them makes another track.'
      : 'Your track is saved as it was when you clicked. Save again to add your changes since then.');
  }
  forgetDrawing(saved);
  if (editor?.paper.isConnected) goHome();
  showNotice('Your track is saved. Everyone on this server can race on it.');
}

window.addEventListener('keydown', (event) => {
  if (isForWindow(event) || !editor?.paper.isConnected) return;
  const typing = event.target instanceof HTMLInputElement;
  if (!typing && (event.ctrlKey || event.metaKey) && event.key === 'z') {
    event.preventDefault();
    editor.undo();
  }
});
