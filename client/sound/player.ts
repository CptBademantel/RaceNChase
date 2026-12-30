import type { Sound } from '../../shared/protocol.ts';
import type { Cue } from './cues.ts';
import { playCue } from './effects.ts';
import { currentSound, gainOf } from './levels.ts';
import { Music } from './music.ts';
import { gain } from './synth.ts';

// Everything that comes out of the speakers. Browsers stay silent until the first click or key.

interface Player {
  readonly ctx: AudioContext;
  readonly effects: GainNode;
  readonly music: GainNode;
  readonly tune: Music;
}

let player: Player | null = null;
let isRacing = (): boolean => false;

function makePlayer(): Player {
  const ctx = new AudioContext();
  // Keeps a crash in the middle of the chorus from distorting.
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -8;
  limit.ratio.value = 12;
  limit.attack.value = 0.003;
  // It also makes everything a little louder, which would be too much at full volume.
  limit.connect(gain(ctx, 0.8, ctx.destination));
  const music = gain(ctx, 0, limit);
  return { ctx, effects: gain(ctx, 0, limit), music, tune: new Music(ctx, music, () => !isRacing()) };
}

/** Seconds for a change of volume, so that it does not click. */
const FADE = 0.05;

function setLevels({ ctx, effects, music, tune }: Player, sound: Sound): void {
  effects.gain.setTargetAtTime(gainOf(sound.effects), ctx.currentTime, FADE);
  music.gain.setTargetAtTime(gainOf(sound.music), ctx.currentTime, FADE);
  if (gainOf(sound.music) > 0) tune.start();
  else tune.stop();
}

/** Call after the volume has changed. */
export function updateLevels(sound: Sound = currentSound()): void {
  if (player) setLevels(player, sound);
}

function wake(): void {
  if (document.hidden) return;
  if (!player) {
    player = makePlayer();
    updateLevels();
  }
  // Phones also stop it by themselves, for example for a call. The next touch brings it back.
  if (player.ctx.state !== 'running') void player.ctx.resume();
}

/** Cues in one go follow each other this closely, in seconds. */
const APART = 0.12;

export function playCues(cues: readonly Cue[]): void {
  // Before the first click they would pile up and all come at once.
  if (!player || player.ctx.state !== 'running' || gainOf(currentSound().effects) === 0) return;
  const { ctx, effects } = player;
  let cars = -1;
  for (const cue of cues) {
    if (cue.type === 'drive') cars++;
    playCue(ctx, effects, ctx.currentTime + 0.01 + Math.max(cars, 0) * APART, cue);
  }
}

/** Call once. The music is calmer while `racing` says no. */
export function startSound(racing: () => boolean): void {
  isRacing = racing;
  // On an iPhone this obeys the switch for silence, and lets music from another app play on.
  const { audioSession } = navigator as { audioSession?: { type: string } };
  if (audioSession) audioSession.type = 'ambient';
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) window.addEventListener(type, wake, true);
  document.addEventListener('visibilitychange', () => {
    if (!player) return;
    void (document.hidden ? player.ctx.suspend() : player.ctx.resume());
  });
}
