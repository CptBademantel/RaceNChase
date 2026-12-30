/**
 * What an account can win: other cars and other trails. They only change how a car looks, never how it drives.
 * What unlocks them follows from the deeds that the server has counted, so nothing else has to be saved, and a
 * new car or a changed goal works for everything that somebody has done before.
 */

/** What counts towards a car or trail. Only cars that reach the finish get any of these, except for a cup. */
export const DEEDS = ['finish', 'win', 'clean', 'strong', 'track', 'record', 'cup'] as const;
export type Deed = (typeof DEEDS)[number];

/** How often an account has done each. */
export type DeedCounts = Readonly<Record<Deed, number>>;

export const NO_DEEDS: DeedCounts = { finish: 0, win: 0, clean: 0, strong: 0, track: 0, record: 0, cup: 0 };

export interface Goal {
  readonly deed: Deed;
  readonly times: number;
}

export interface Item {
  readonly id: string;
  readonly name: string;
  /** Null for what everyone has from the start. */
  readonly goal: Goal | null;
}

/** In the order of the garage. client/cars.ts draws them. */
export const CARS = [
  { id: 'classic', name: 'Classic', goal: null },
  { id: 'buggy', name: 'Buggy', goal: { deed: 'finish', times: 1 } },
  { id: 'police', name: 'Police car', goal: { deed: 'strong', times: 1 } },
  { id: 'muscle', name: 'Muscle car', goal: { deed: 'win', times: 3 } },
  { id: 'rally', name: 'Rally car', goal: { deed: 'track', times: 5 } },
  { id: 'pickup', name: 'Pickup', goal: { deed: 'finish', times: 20 } },
  { id: 'formula', name: 'Formula car', goal: { deed: 'win', times: 15 } },
  { id: 'rocket', name: 'Rocket', goal: { deed: 'clean', times: 10 } },
  { id: 'prototype', name: 'Prototype', goal: { deed: 'cup', times: 1 } },
] as const satisfies readonly Item[];

export const TRAILS = [
  { id: 'line', name: 'Line', goal: null },
  { id: 'tires', name: 'Tire tracks', goal: { deed: 'finish', times: 5 } },
  { id: 'ribbon', name: 'Ribbon', goal: { deed: 'record', times: 1 } },
  { id: 'lightning', name: 'Lightning', goal: { deed: 'clean', times: 3 } },
  { id: 'checkered', name: 'Checkered', goal: { deed: 'win', times: 10 } },
  { id: 'stars', name: 'Stars', goal: { deed: 'track', times: 12 } },
] as const satisfies readonly Item[];

export type CarId = (typeof CARS)[number]['id'];
export type TrailId = (typeof TRAILS)[number]['id'];

/** How a car looks, apart from its color, which is chosen for each race. */
export interface Look {
  readonly car: CarId;
  readonly trail: TrailId;
}

export const PLAIN: Look = { car: 'classic', trail: 'line' };

const GOALS: Record<Deed, (times: number) => string> = {
  finish: (n) => (n === 1 ? 'Finish a race' : `Finish ${n} races`),
  win: (n) => (n === 1 ? 'Win a race' : `Win ${n} races`),
  clean: (n) => (n === 1 ? 'Win a race without a crash' : `Win ${n} races without a crash`),
  strong: (n) => (n === 1 ? 'Beat a hard or perfect AI' : `Beat a hard or perfect AI ${n} times`),
  track: (n) => (n === 1 ? 'Finish a race on any track' : `Finish on ${n} different tracks`),
  record: (n) => (n === 1 ? 'Beat your own best run' : `Beat your own best runs ${n} times`),
  cup: (n) => (n === 1 ? 'Win a tournament' : `Win ${n} tournaments`),
};

export const goalText = ({ deed, times }: Goal): string => GOALS[deed](times);

export const isUnlocked = ({ goal }: Item, counts: DeedCounts): boolean => goal === null || counts[goal.deed] >= goal.times;

/** The names of the cars and trails that somebody has now and did not have before. */
export const newlyUnlocked = (before: DeedCounts, now: DeedCounts): string[] =>
  [...CARS, ...TRAILS].filter((item) => isUnlocked(item, now) && !isUnlocked(item, before)).map((item) => item.name);
