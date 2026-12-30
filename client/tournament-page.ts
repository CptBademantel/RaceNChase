import type { TournamentView } from '../shared/protocol.ts';
import { NEW_TOURNAMENT } from './address.ts';
import { account, leavePage, page, send, state } from './app.ts';
import { currentJoinForm, dropJoinForm, keepJoinForm } from './lobby/join-form.ts';
import { aiPicker, inviteFriends, linkToJoin } from './lobby/parts.ts';
import { NAMES_KEY, savedNames } from './names.ts';
import { goHome } from './navigation.ts';
import { tournamentForm, tournamentPage } from './tournament.ts';

export function openNewTournament(): void {
  history.pushState(null, '', NEW_TOURNAMENT);
  showNewTournament();
}

export function showNewTournament(): void {
  // News about the account must not throw away what is in the form.
  if (page.classList.contains('cup-setup')) return;
  leavePage();
  document.title = 'New tournament';
  page.className = 'page cup-setup';
  page.replaceChildren(tournamentForm({
    tracks: state.tracks, player: savedNames()[0]!, hasAccount: account.me !== null, onClose: goHome,
    onCreate: (message) => {
      if (!account.me) localStorage.setItem(NAMES_KEY, JSON.stringify([message.player, ...savedNames().slice(1)]));
      send(message);
    },
  }));
}

export function showTournament(view: TournamentView): void {
  account.hideInvites((code) => code === view.code);
  leavePage();
  state.tournament = view;
  document.title = view.name;
  const isIn = view.entrants.some((e) => e.yours);
  if (isIn || view.status !== 'lobby') dropJoinForm();
  else keepJoinForm(view.code, 1, 'Join this tournament');
  page.className = 'page cup';
  page.replaceChildren(...tournamentPage(view, {
    send: (message) => void send(message), goHome, joinForm: currentJoinForm(), aiPicker, link: linkToJoin,
    invites: inviteFriends(view.entrants),
  }));
}
