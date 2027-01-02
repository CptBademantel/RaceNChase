import type { ServerMessage } from '../shared/protocol.ts';
import { RULES_VERSION } from '../shared/rules/version.ts';
import { linkInAddress } from './account.ts';
import { codeInAddress } from './address.ts';
import { account, connect, notice, page, showNotice, state } from './app.ts';
import { showEditor, trackSaved } from './editor-page.ts';
import { showGate } from './gate.ts';
import { updateGarage } from './garage.ts';
import { siteHeader } from './header.ts';
import { askForBestRuns, showBestRuns } from './home/best-runs.ts';
import { choice } from './home/choice.ts';
import { updateFriends } from './home/friends.ts';
import { showHome } from './home/home.ts';
import { updateRaceList, updateTournamentList } from './home/race-lists.ts';
import { updateTracks } from './home/tracks.ts';
import { showLobby } from './lobby/lobby.ts';
import { updateSetup } from './lobby/setup.ts';
import { followAddress, goHome, setPages } from './navigation.ts';
import { heard, receiveChat, unlockChat, unsay } from './race/chat.ts';
import { updateWatchers } from './race/info.ts';
import { showRace } from './race/race.ts';
import { announceResult, hasJustEnded, keepResult } from './race/result.ts';
import { restoreSettings, settingsSaved } from './settings.ts';
import { listen } from './sound/sound.ts';
import { showNewTournament, showTournament } from './tournament-page.ts';
import { updateBuild } from './upgrades.ts';
import { isPast } from './visits.ts';

// Starts the page and passes each message from the server on to the part that it is about.

setPages({ showGate, showHome, showEditor, showNewTournament });
document.querySelector<HTMLElement>('#app')!.append(siteHeader(goHome, account.button), account.invites, notice, page);

function receive(message: ServerMessage): void {
  // Must not get in the way of a move that is on its way to the server.
  if (message.type === 'watchers') return updateWatchers(message.code, message.watchers);
  if (message.type === 'chat' || message.type === 'said') return receiveChat(message);
  if (message.type === 'heard') return heard(message.code);
  if (message.type === 'unsaid') return unsay(message.code, message.line);
  if (message.type === 'reported') return showNotice('Thank you. The admins will look at it.');
  if (message.type === 'settingsSaved') return settingsSaved();
  // News about friends does not answer a click.
  if (message.type !== 'me' && message.type !== 'bestRuns') state.waiting = false;
  if (isPast(message)) return;
  switch (message.type) {
    case 'locked':
      state.locked = true;
      state.tracks = [];
      account.update(null);
      updateGarage(null);
      restoreSettings(null, true);
      return showGate();
    case 'welcome':
      state.locked = false;
      state.tracks = message.tracks;
      account.update(message.me);
      updateGarage(message.me);
      restoreSettings(message.me, true);
      unlockChat();
      return followAddress();
    case 'link':
      return account.showLink(message);
    case 'me': {
      const before = account.me?.name;
      account.update(message.me);
      updateGarage(message.me);
      restoreSettings(message.me, false);
      if (linkInAddress() && message.me) followAddress();
      else if (state.race?.status === 'lobby') showLobby(state.race);
      else if (state.tournament?.status === 'lobby') showTournament(state.tournament);
      else if (page.classList.contains('home')) {
        if (before !== message.me?.name) showHome();
        else {
          updateFriends();
          askForBestRuns();
        }
      }
      else if (page.classList.contains('cup-setup') && before !== message.me?.name) {
        page.className = 'page';
        showNewTournament();
      }
      return;
    }
    case 'pinChanged':
      account.say('Your PIN is changed.');
      return;
    case 'garminLinked':
      account.say('Your watch is connected.');
      return;
    case 'tracks':
      state.tracks = message.tracks;
      updateSetup(state.race);
      return updateTracks();
    case 'trackSaved':
      choice.track = message.id;
      return trackSaved(message.save);
    case 'races':
      return updateRaceList(message.races);
    case 'bestRuns':
      return showBestRuns(message);
    case 'tournaments':
      return updateTournamentList(message.tournaments);
    case 'tournament':
      if (codeInAddress() !== message.tournament.code) history.pushState(null, '', `#${message.tournament.code}`);
      return showTournament(message.tournament);
    case 'race': {
      if (message.race.rules !== RULES_VERSION) return showNotice('The driving rules have changed. Reload the page.');
      const before = state.race;
      if (keepResult(message.race)) return showRace(state.race!);
      const hear = listen();
      state.race = message.race;
      state.nextLobby = null;
      state.tournament = null;
      if (codeInAddress() !== message.race.code) history.pushState(null, '', `#${message.race.code}`);
      if (message.race.status === 'lobby') return showLobby(message.race);
      showRace(message.race);
      hear(message.race);
      if (hasJustEnded(before, message.race)) announceResult(message.race);
      return;
    }
    case 'closed':
      updateBuild(null);
      updateSetup(null);
      history.replaceState(null, '', location.pathname + location.search);
      return showHome();
    case 'error':
      unlockChat();
      updateSetup(state.race, true);
      if (state.raceState && state.race && state.race.status !== 'lobby') showRace(state.race);
      if (!account.say(message.message)) showNotice(message.message);
      return;
  }
}

window.addEventListener('popstate', followAddress);
connect(receive);
