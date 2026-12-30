import type { Cue } from './cues.ts';
import { filter, gain, hiss, pitchOf, shaped, tone } from './synth.ts';

// What each cue sounds like.

type Maker<T extends Cue['type']> = (ctx: BaseAudioContext, out: AudioNode, at: number, cue: Extract<Cue, { readonly type: T }>) => void;

/** Beyond this a car sounds as fast as it gets. */
const TOP_SPEED = 12;

const revs = (speed: number): number => 48 + Math.min(speed, TOP_SPEED) * 13;

/** A short rev that rises when the car speeds up and falls when it brakes. */
const drive: Maker<'drive'> = (ctx, out, at, { from, to }) => {
  const length = 0.5 + Math.min(to, TOP_SPEED) * 0.02;
  // Without this small rise, a car that keeps its speed would only hum.
  const goal = revs(to) * (to > from ? 1.25 : to < from ? 0.9 : 1.06);
  const body = shaped(ctx, at, { peak: 0.3, attack: 0.03, hold: length * 0.45, end: length }, out);
  const muffler = filter(ctx, 'lowpass', 500 + Math.min(to, TOP_SPEED) * 130, body, 2);
  tone(ctx, 'sawtooth', revs(from), at, length, muffler, goal, length * 0.6);
  tone(ctx, 'sawtooth', revs(from) * 1.5, at, length, gain(ctx, 0.4, muffler), goal * 1.5, length * 0.6, 9);
  tone(ctx, 'square', revs(from) / 2, at, length, gain(ctx, 0.5, muffler), goal / 2, length * 0.6);
  hiss(ctx, at, length, filter(ctx, 'bandpass', 900, gain(ctx, 0.12, body)));
};

/** A thud, a burst of rubble and a few bent pieces of metal, all bigger at a higher speed. */
const crash: Maker<'crash'> = (ctx, out, at, { speed }) => {
  const force = 0.6 + 0.4 * Math.min(speed / 8, 1);
  const start = at + 0.12;
  tone(ctx, 'sine', 150, start, 0.5, shaped(ctx, start, { peak: 0.8 * force, end: 0.45 }, out), 38, 0.3);
  const rubble = filter(ctx, 'lowpass', 5000, shaped(ctx, start, { peak: 0.6 * force, end: 0.35 + 0.5 * force }, out));
  rubble.frequency.exponentialRampToValueAtTime(350, start + 0.7);
  hiss(ctx, start, 1, rubble);
  for (const [i, pitch] of [523, 811, 1307, 1993].entries()) {
    const late = start + i * 0.035;
    tone(ctx, 'square', pitch, late, 0.5, shaped(ctx, late, { peak: 0.05 * force, end: 0.18 + 0.3 / (i + 1) }, out), pitch * 0.94);
  }
};

const turbo: Maker<'turbo'> = (ctx, out, at) => {
  const wind = filter(ctx, 'bandpass', 400, shaped(ctx, at, { peak: 1.1, attack: 0.25, end: 0.75 }, out), 1.5);
  wind.frequency.setValueAtTime(400, at);
  wind.frequency.exponentialRampToValueAtTime(4500, at + 0.45);
  hiss(ctx, at, 0.8, wind);
  tone(ctx, 'triangle', 220, at, 0.6, shaped(ctx, at, { peak: 0.26, attack: 0.1, end: 0.55 }, out), 880, 0.4);
};

/** Tires that lose their grip. */
const oil: Maker<'oil'> = (ctx, out, at) => {
  const wet = shaped(ctx, at + 0.1, { peak: 0.55, attack: 0.08, hold: 0.2, end: 0.6 }, out);
  const squeal = filter(ctx, 'bandpass', 1300, wet, 3);
  const whine = tone(ctx, 'sawtooth', 1150, at + 0.1, 0.65, squeal, 780, 0.55);
  tone(ctx, 'sine', 23, at + 0.1, 0.65, gain(ctx, 70, whine.frequency));
  hiss(ctx, at + 0.1, 0.65, filter(ctx, 'bandpass', 2200, gain(ctx, 0.6, wet)));
};

/** Many small stones, one after another. */
const gravel: Maker<'gravel'> = (ctx, out, at) => {
  for (let i = 0; i < 11; i++) {
    const hit = at + 0.08 + i * 0.045 + Math.random() * 0.02;
    hiss(ctx, hit, 0.07, filter(ctx, 'bandpass', 900 + Math.random() * 1800, shaped(ctx, hit, { peak: 1 - i * 0.06, end: 0.06 }, out), 1.2));
  }
};

/** Notes in a row, each as [MIDI number, start, length] in seconds. */
function brass(ctx: BaseAudioContext, out: AudioNode, at: number, notes: readonly (readonly [midi: number, start: number, length: number])[], peak: number): void {
  for (const [midi, start, length] of notes) {
    const from = at + start;
    const bright = filter(ctx, 'lowpass', 900, shaped(ctx, from, { peak, attack: 0.02, hold: length * 0.6, end: length + 0.25 }, out), 1);
    bright.frequency.setValueAtTime(900, from);
    bright.frequency.exponentialRampToValueAtTime(4200, from + 0.06);
    bright.frequency.exponentialRampToValueAtTime(1400, from + length + 0.2);
    for (const detune of [-7, 7]) tone(ctx, 'sawtooth', pitchOf(midi), from, length + 0.3, bright, undefined, undefined, detune);
  }
}

/** The lights go out: two low beeps and a high one. */
const start: Maker<'start'> = (ctx, out, at) => {
  for (const [i, pitch] of [440, 440, 880].entries()) {
    const from = at + i * 0.32;
    const end = i === 2 ? 0.6 : 0.2;
    tone(ctx, 'square', pitch, from, end, filter(ctx, 'lowpass', 2500, shaped(ctx, from, { peak: 0.28, hold: end * 0.5, end }, out)));
  }
};

const lap: Maker<'lap'> = (ctx, out, at) => {
  for (const [i, midi] of [76, 83].entries()) {
    const from = at + 0.15 + i * 0.12;
    tone(ctx, 'triangle', pitchOf(midi), from, 0.6, shaped(ctx, from, { peak: 0.35, end: 0.55 }, out));
    tone(ctx, 'sine', pitchOf(midi + 12), from, 0.6, shaped(ctx, from, { peak: 0.1, end: 0.35 }, out));
  }
};

/** Waits for the last car to arrive. */
const AFTER_THE_CAR = 0.35;

/** A fanfare in A major, while the music is in A minor. */
const win: Maker<'win'> = (ctx, out, at) =>
  brass(ctx, out, at + AFTER_THE_CAR, [
    [69, 0, 0.12], [69, 0.16, 0.12], [73, 0.32, 0.12], [76, 0.48, 0.3], [73, 0.8, 0.12],
    [81, 0.98, 1.1], [76, 0.98, 1.1], [73, 0.98, 1.1], [57, 0.98, 1.1],
  ], 0.12);

/** Three steps down, short and not too sad. */
const lose: Maker<'lose'> = (ctx, out, at) => brass(ctx, out, at + AFTER_THE_CAR, [[69, 0, 0.2], [67, 0.28, 0.2], [64, 0.56, 0.7], [57, 0.56, 0.7]], 0.09);

const MAKERS: { readonly [T in Cue['type']]: Maker<T> } = { start, drive, crash, turbo, oil, gravel, lap, win, lose };

/** The cars of others are further away. */
const OTHERS = 0.5;

export function playCue(ctx: BaseAudioContext, out: AudioNode, at: number, cue: Cue): void {
  const pan = ctx.createStereoPanner();
  pan.pan.value = cue.side * 0.6;
  pan.connect(out);
  (MAKERS[cue.type] as Maker<Cue['type']>)(ctx, gain(ctx, cue.own ? 1 : OTHERS, pan), at, cue as never);
}
