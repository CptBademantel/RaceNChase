// The building blocks of every sound. All of them are made on the spot, so there are no sound files to load.

/** The pitch of a note in Hz, by its MIDI number. */
export const pitchOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

const noises = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Two seconds of white noise, made once. */
export function noiseOf(ctx: BaseAudioContext): AudioBuffer {
  let noise = noises.get(ctx);
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    noises.set(ctx, noise);
  }
  return noise;
}

/** Leads to another node, or moves one of the values of a node up and down. */
export function gain(ctx: BaseAudioContext, value: number, out: AudioNode | AudioParam): GainNode {
  const node = ctx.createGain();
  node.gain.value = value;
  if (out instanceof AudioParam) node.connect(out);
  else node.connect(out);
  return node;
}

export function filter(ctx: BaseAudioContext, type: BiquadFilterType, frequency: number, out: AudioNode, q = 0.7): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = frequency;
  node.Q.value = q;
  node.connect(out);
  return node;
}

/** How a sound comes and goes, in seconds: it rises for `attack`, stays until `hold` and is gone at `end`. */
export interface Shape {
  readonly peak: number;
  readonly attack?: number;
  readonly hold?: number;
  readonly end: number;
}

/** Quiet enough to count as silence. Exponential ramps cannot reach zero. */
const SILENT = 0.0001;

export function shaped(ctx: BaseAudioContext, at: number, { peak, attack = 0.004, hold = attack, end }: Shape, out: AudioNode): GainNode {
  const node = gain(ctx, 0, out);
  node.gain.setValueAtTime(0, at);
  node.gain.linearRampToValueAtTime(peak, at + attack);
  node.gain.setValueAtTime(peak, at + Math.max(hold, attack));
  node.gain.exponentialRampToValueAtTime(SILENT, at + end);
  return node;
}

/** A tone from `at` on, which can slide to another pitch. The end of the shape has to come within `length`. */
export function tone(ctx: BaseAudioContext, type: OscillatorType, from: number, at: number, length: number, out: AudioNode, to = from, slide = length, detune = 0): OscillatorNode {
  const node = ctx.createOscillator();
  node.type = type;
  node.detune.value = detune;
  node.frequency.setValueAtTime(from, at);
  if (to !== from) node.frequency.exponentialRampToValueAtTime(to, at + slide);
  node.connect(out);
  node.start(at);
  node.stop(at + length);
  return node;
}

export function hiss(ctx: BaseAudioContext, at: number, length: number, out: AudioNode): void {
  const node = ctx.createBufferSource();
  node.buffer = noiseOf(ctx);
  node.loop = true;
  node.connect(out);
  // Always the same piece of noise would sound like a machine gun.
  node.start(at, Math.random());
  node.stop(at + length);
}
