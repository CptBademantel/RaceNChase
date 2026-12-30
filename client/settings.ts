import type { MeView, NewSettings, Sound } from '../shared/protocol.ts';
import type { ZoneKind } from '../shared/rules/track.ts';
import { account, send } from './app.ts';
import { choice } from './home/choice.ts';
import { showSound } from './sound/controls.ts';
import { saveSound, storedSound } from './sound/levels.ts';
import { showTheme, storedTheme } from './theme.ts';
import { hasStoredZoneKinds, savedZoneKinds, saveZoneKinds } from './zones.ts';

// Choices that an account brings along to every device. This browser keeps a copy of them, which guests use
// as well, and which gives the page the right colors before the server has answered.

/** Chosen here, but the server has not said yet that it has them. */
let unsaved: NewSettings = {};
/** How many answers to that are still on their way. */
let answers = 0;
/** Whose settings this browser shows. */
let owner: string | null = null;

function save(settings: NewSettings): void {
  if (!account.me) return;
  unsaved = { ...unsaved, ...settings };
  // Out of reach, they wait for the next connection.
  if (send({ type: 'saveSettings', ...unsaved })) answers++;
}

export function chooseTheme(theme: string): void {
  showTheme(theme);
  save({ theme });
}

export function chooseZones(zones: readonly ZoneKind[]): void {
  choice.zones = zones;
  saveZoneKinds(zones);
  save({ zones });
}

export function chooseSound(sound: Sound): void {
  saveSound(sound);
  showSound(sound);
  save({ sound });
}

/** Call when the server has saved settings. */
export function settingsSaved(): void {
  answers = Math.max(answers - 1, 0);
  if (answers === 0) unsaved = {};
}

/**
 * Shows what the account has saved. An account without a saved choice takes over the one of this browser.
 * Call before the page is drawn, with `isNew` for the first message of a connection.
 */
export function restoreSettings(me: MeView | null, isNew: boolean): void {
  const isOther = me?.name !== owner;
  owner = me?.name ?? null;
  if (isOther || isNew) answers = 0;
  if (isOther) unsaved = {};
  if (!me) return;
  const { theme, zones, sound } = me.settings;
  const missing: NewSettings = { ...unsaved };
  // What was just chosen here is newer than what the server says.
  if (unsaved.theme === undefined) {
    if (theme !== null) showTheme(theme);
    else {
      const stored = storedTheme();
      if (stored !== null) missing.theme = stored;
    }
  }
  // Zones that change on another device must not change a form that is being filled in here.
  if (unsaved.zones === undefined && (isOther || isNew)) {
    if (zones !== null) {
      choice.zones = zones;
      saveZoneKinds(zones);
    } else if (hasStoredZoneKinds()) missing.zones = savedZoneKinds();
  }
  // Two devices next to each other may be on at the same time, so muting one of them leaves the other alone.
  if (unsaved.sound === undefined && (isOther || isNew)) {
    if (sound !== null) {
      saveSound(sound);
      showSound(sound);
    } else {
      const stored = storedSound();
      if (stored !== null) missing.sound = stored;
    }
  }
  if ((isOther || isNew) && Object.keys(missing).length > 0) save(missing);
}
