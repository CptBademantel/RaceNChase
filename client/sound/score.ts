// The music, written down as notes. It was made for this game. One round takes 48 bars, then it starts over.

/** Beats per minute. */
const TEMPO = 104;
/** A bar has 16 steps, four to a beat. */
export const STEPS = 16;
export const STEP_TIME = 60 / TEMPO / 4;
export const BAR_TIME = STEP_TIME * STEPS;

export type Voice = 'pad' | 'bass' | 'arp' | 'lead' | 'kick' | 'snare' | 'hat';

export interface Note {
  readonly voice: Voice;
  /** The step of the bar it starts at. */
  readonly step: number;
  /** In steps. */
  readonly length: number;
  /** The MIDI number of the pitch. Drums have none. */
  readonly midi: number;
  /** From 0 to 1. */
  readonly strength: number;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** The MIDI number of a note like "C#5". */
const midiOf = (name: string): number => NAMES.indexOf(name.slice(0, -1)) + 12 * (Number(name.at(-1)) + 1);

interface Chord {
  readonly bass: number;
  readonly notes: readonly number[];
}

const chord = (bass: string, notes: string): Chord => ({ bass: midiOf(bass), notes: notes.split(' ').map(midiOf) });

const Am = chord('A1', 'A3 C4 E4 B4');
const F = chord('F1', 'F3 A3 C4 E4');
const Dm = chord('D2', 'A3 C4 D4 F4');
const G = chord('G1', 'G3 B3 D4 A4');
const Em = chord('E1', 'G3 B3 D4 E4');
const C = chord('C2', 'G3 C4 E4 G4');
const Bb = chord('A#1', 'A#3 D4 F4 A4');
const E = chord('E1', 'G#3 B3 E4 B4');

const VERSE = [Am, Am, F, F, Dm, Dm, G, Em];
const CHORUS = [F, G, Am, C, F, G, Bb, E];
const BREAK = [F, F, Am, Am, Dm, Dm, E, E];

/** Melodies, a line per bar: each note with its length in steps. "-" is a rest. */
const VERSE_TUNE = [
  'E5:6 D5:2 C5:4 A4:4',
  'B4:4 C5:4 E5:8',
  'A5:6 G5:2 E5:4 C5:4',
  'D5:4 E5:4 C5:8',
  'F5:6 E5:2 D5:4 A4:4',
  'C5:4 D5:4 F5:8',
  'D5:6 E5:2 D5:4 B4:4',
  'G4:4 A4:4 B4:8',
];
const CHORUS_TUNE = [
  'A4:2 C5:2 F5:4 E5:4 C5:4',
  'B4:2 D5:2 G5:4 F5:4 D5:4',
  'C5:2 E5:2 A5:8 G5:4',
  'E5:4 G5:4 E5:8',
  'A5:4 G5:2 F5:2 E5:4 C5:4',
  'D5:4 B4:4 G4:4 D5:4',
  'D5:6 F5:2 A#5:8',
  'G#5:4 E5:4 B4:4 -:4',
];
const BREAK_TUNE = ['-:8 E5:8', 'C5:16', '-:8 E5:8', 'B4:16', '-:8 F5:8', 'D5:16', '-:8 E5:8', 'G#4:16'];

interface Section {
  readonly chords: readonly Chord[];
  readonly tune?: readonly string[];
  /** Whether the tune also sounds an octave lower. */
  readonly full?: true;
  readonly drums: 'none' | 'light' | 'all';
}

const SECTIONS: readonly Section[] = [
  { chords: VERSE, drums: 'light' },
  { chords: VERSE, tune: VERSE_TUNE, drums: 'all' },
  { chords: CHORUS, tune: CHORUS_TUNE, drums: 'all' },
  { chords: BREAK, tune: BREAK_TUNE, drums: 'none' },
  { chords: VERSE, tune: VERSE_TUNE, full: true, drums: 'all' },
  { chords: CHORUS, tune: CHORUS_TUNE, full: true, drums: 'all' },
];

/** Every section is this long. */
const SECTION_BARS = 8;
export const BARS = SECTIONS.length * SECTION_BARS;

function tuneNotes(line: string, strength: number, shift = 0): Note[] {
  let step = 0;
  return line.split(' ').flatMap((part): Note[] => {
    const [name, steps] = part.split(':') as [string, string];
    const length = Number(steps);
    const at = step;
    step += length;
    return name === '-' ? [] : [{ voice: 'lead', step: at, length, midi: midiOf(name) + shift, strength }];
  });
}

/** Which note of the chord comes at each step, from low to high. */
const ARP = [0, 2, 1, 3, 2, 1, 3, 2, 0, 2, 1, 3, 2, 3, 1, 2];

const drum = (voice: Voice, step: number, strength: number): Note => ({ voice, step, length: 1, midi: 0, strength });

function drumNotes(kind: Section['drums'], isLast: boolean): Note[] {
  // Rolls into the next section.
  const fill = isLast ? [10, 12, 13, 14, 15].map((step, i) => drum('snare', step, 0.4 + i * 0.12)) : [];
  if (kind === 'none') return fill;
  const kicks = [0, 4, 8, 12].map((step) => drum('kick', step, 1));
  const hats = [2, 6, 10, 14].map((step) => drum('hat', step, 0.8));
  if (kind === 'light') return [...kicks, ...hats, ...fill];
  const between = [0, 3, 4, 7, 8, 11, 12, 15].map((step) => drum('hat', step, 0.35));
  const snares = isLast ? [4] : [4, 12];
  return [...kicks, ...hats, ...between, ...snares.map((step) => drum('snare', step, 1)), ...fill];
}

/** All notes of one bar. The calm version is for everywhere but the race: without drums and tune. */
export function barNotes(bar: number, calm: boolean): Note[] {
  const section = SECTIONS[Math.floor(bar / SECTION_BARS) % SECTIONS.length]!;
  const at = bar % SECTION_BARS;
  const { bass, notes } = section.chords[at]!;
  const isLight = calm || section.drums === 'none';
  const line = section.tune?.[at];
  return [
    ...notes.map((midi): Note => ({ voice: 'pad', step: 0, length: STEPS, midi, strength: calm ? 0.8 : 1 })),
    ...ARP.flatMap((n, step): Note[] => (calm && step % 2 === 1 ? [] : [{ voice: 'arp', step, length: 1, midi: notes[n]! + 12, strength: step % 4 === 0 ? 1 : 0.7 }])),
    ...(isLight
      ? [{ voice: 'bass', step: 0, length: STEPS, midi: bass, strength: 0.6 } as const]
      : Array.from({ length: 8 }, (_, i): Note => ({ voice: 'bass', step: i * 2, length: 1.7, midi: bass + (i % 4 === 3 ? 12 : 0), strength: i % 2 === 0 ? 1 : 0.8 }))),
    ...(calm ? [] : drumNotes(section.drums, at === SECTION_BARS - 1)),
    ...(calm || !line ? [] : [...tuneNotes(line, 1), ...(section.full ? tuneNotes(line, 0.5, -12) : [])]),
  ];
}
