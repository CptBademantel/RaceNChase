import { EDITOR } from './address.ts';
import { page, send, showNotice, state } from './app.ts';
import { isForWindow } from './dom.ts';
import { Editor } from './editor.ts';
import { goHome } from './navigation.ts';

let editor: Editor | null = null;

export function openEditor(id: string): void {
  history.pushState(null, '', EDITOR + id);
  showEditor();
}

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
      if (!send({ type: 'saveTrack', id, draft })) showNotice('The server is out of reach. Your drawing is kept on this device.');
    },
    onClose: goHome,
  });
  page.className = 'page race';
  page.replaceChildren(editor.paper, editor.tools);
}

window.addEventListener('keydown', (event) => {
  if (isForWindow(event) || !editor?.paper.isConnected) return;
  const typing = event.target instanceof HTMLInputElement;
  if (!typing && (event.ctrlKey || event.metaKey) && event.key === 'z') {
    event.preventDefault();
    editor.undo();
  }
});
