import { BARS, barNotes, BAR_TIME, STEP_TIME, type Note } from './score.ts';
import { filter, gain, hiss, noiseOf, pitchOf, shaped, tone } from './synth.ts';

/** The instruments, and the room that they play in. */
export class Band {
  readonly #ctx: BaseAudioContext;
  readonly #out: AudioNode;
  readonly #pad: AudioNode;
  readonly #arp: AudioNode;
  readonly #lead: AudioNode;
  readonly #bass: AudioNode;
  /** Pads and bass make room for every kick, the pumping that this kind of music is known for. */
  readonly #pump: GainNode;

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.#ctx = ctx;
    this.#out = out;
    const room = ctx.createConvolver();
    room.buffer = echoOf(ctx);
    room.connect(gain(ctx, 0.5, out));

    const echo = ctx.createDelay(1);
    echo.delayTime.value = STEP_TIME * 3;
    echo.connect(filter(ctx, 'lowpass', 2600, gain(ctx, 0.38, echo)));
    echo.connect(gain(ctx, 0.5, out));

    this.#pump = gain(ctx, 1, out);
    this.#pad = filter(ctx, 'lowpass', 1100, this.#pump);
    this.#pad.connect(gain(ctx, 0.6, room));
    this.#bass = filter(ctx, 'lowpass', 750, this.#pump, 1.5);
    this.#arp = filter(ctx, 'lowpass', 3200, out);
    this.#arp.connect(gain(ctx, 0.5, echo));
    this.#lead = filter(ctx, 'lowpass', 3600, out);
    this.#lead.connect(gain(ctx, 0.45, echo));
    this.#lead.connect(gain(ctx, 0.35, room));
  }

  /** Plays the notes of a bar that starts at the given time. */
  play(notes: readonly Note[], start: number): void {
    for (const note of notes) this.#play(note, start + note.step * STEP_TIME, note.length * STEP_TIME);
  }

  #play({ voice, midi, strength }: Note, at: number, length: number): void {
    const ctx = this.#ctx;
    const pitch = pitchOf(midi);
    switch (voice) {
      case 'pad': {
        const swell = shaped(ctx, at, { peak: 0.05 * strength, attack: 0.35, hold: length, end: length + 0.5 }, this.#pad);
        for (const detune of [-9, 8]) tone(ctx, 'sawtooth', pitch, at, length + 0.55, swell, undefined, undefined, detune);
        return;
      }
      case 'bass': {
        const body = shaped(ctx, at, { peak: 0.26 * strength, attack: 0.008, hold: length * 0.5, end: length }, this.#bass);
        tone(ctx, 'sawtooth', pitch, at, length, body);
        // Small speakers cannot play the lowest notes, but they can play this one.
        tone(ctx, 'square', pitch * 2, at, length, gain(ctx, 0.3, body));
        return;
      }
      case 'arp':
        tone(ctx, 'square', pitch, at, 0.22, shaped(ctx, at, { peak: 0.05 * strength, end: 0.2 }, this.#arp));
        return;
      case 'lead': {
        const body = shaped(ctx, at, { peak: 0.1 * strength, attack: 0.02, hold: length * 0.75, end: length + 0.12 }, this.#lead);
        const wobble = ctx.createGain();
        // Only long notes get to swing.
        wobble.gain.setValueAtTime(0, at + 0.2);
        wobble.gain.linearRampToValueAtTime(8, at + 0.6);
        tone(ctx, 'sine', 5.2, at, length + 0.15, wobble);
        for (const [type, detune] of [['sawtooth', -6], ['sawtooth', 6]] as const) wobble.connect(tone(ctx, type, pitch, at, length + 0.15, body, undefined, undefined, detune).detune);
        return;
      }
      case 'kick':
        tone(ctx, 'sine', 160, at, 0.32, shaped(ctx, at, { peak: 0.6 * strength, attack: 0.002, end: 0.3 }, this.#out), 46, 0.09);
        this.#pump.gain.setValueAtTime(0.45, at);
        this.#pump.gain.linearRampToValueAtTime(1, at + STEP_TIME * 3);
        return;
      case 'snare':
        hiss(ctx, at, 0.25, filter(ctx, 'bandpass', 2100, shaped(ctx, at, { peak: 0.5 * strength, attack: 0.002, hold: 0.05, end: 0.22 }, this.#out), 0.6));
        tone(ctx, 'triangle', 210, at, 0.14, shaped(ctx, at, { peak: 0.25 * strength, attack: 0.002, end: 0.12 }, this.#out), 150);
        return;
      case 'hat':
        hiss(ctx, at, 0.06, filter(ctx, 'highpass', 7500, shaped(ctx, at, { peak: 0.13 * strength, attack: 0.001, end: 0.05 }, this.#out)));
    }
  }
}

/** The sound of a large room: noise that dies away. */
function echoOf(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 1.6);
  const echo = ctx.createBuffer(2, length, ctx.sampleRate);
  const noise = noiseOf(ctx).getChannelData(0);
  for (const side of [0, 1]) {
    const samples = echo.getChannelData(side);
    for (let i = 0; i < length; i++) samples[i] = noise[(i + side * 7919) % noise.length]! * (1 - i / length) ** 3;
  }
  return echo;
}

/** Seconds between two looks at the clock, and how far ahead a bar is handed over. Both are long, so a busy page never makes the music stumble. */
const LOOK = 0.3;
const AHEAD = 1;

/** Plays the music round after round. */
export class Music {
  readonly #ctx: BaseAudioContext;
  readonly #band: Band;
  readonly #isCalm: () => boolean;
  #bar = 0;
  /** When the next bar starts. */
  #next = 0;
  #timer = 0;

  constructor(ctx: BaseAudioContext, out: AudioNode, isCalm: () => boolean) {
    this.#ctx = ctx;
    this.#band = new Band(ctx, out);
    this.#isCalm = isCalm;
  }

  /** Goes on where it stopped. Does nothing while it plays. */
  start(): void {
    if (this.#timer !== 0) return;
    this.#timer = window.setInterval(() => this.#fill(), LOOK * 1000);
    this.#fill();
  }

  /** No new bars after this. What has been handed over still plays, so turn it down as well. */
  stop(): void {
    clearInterval(this.#timer);
    this.#timer = 0;
  }

  #fill(): void {
    const now = this.#ctx.currentTime;
    // After a break, or when the page was held up for longer than planned.
    if (this.#next < now) this.#next = now + 0.1;
    while (this.#next < now + AHEAD) {
      this.#band.play(barNotes(this.#bar, this.#isCalm()), this.#next);
      this.#bar = (this.#bar + 1) % BARS;
      this.#next += BAR_TIME;
    }
  }
}
