import { PARTS, SLOTS, type Build, type CarId, type PartId } from './garage.ts';
import type { Traits } from './rules/traits.ts';

/**
 * How each car and upgrade drives. Every one has a strength and a weakness, and the numbers were chosen so that no
 * combination is the best on every track. They can be changed at any time: a race that has started keeps its own copy.
 */

/** Which cars can do what in a race. In a race where they are all the same, a car is only a look. */
export const CAR_RULES = ['same', 'own', 'all'] as const;
/** `own` means the cars and upgrades that each player has unlocked, and `all` that everyone can take any. */
export type CarRules = (typeof CAR_RULES)[number];

interface Character {
  readonly strength: string;
  readonly weakness: string;
}

/** The cars that differ from the classic one. */
const CHARACTERS: Partial<Record<CarId, Character & { readonly traits: Traits }>> = {
  rally: { traits: { grip: true, topSpeed: 7 }, strength: 'Steers freely on oil and gravel', weakness: 'Top speed 7' },
  pickup: { traits: { crash: 'light', topSpeed: 7 }, strength: 'Misses only a third of its speed in turns after a crash', weakness: 'Top speed 7' },
  muscle: { traits: { strongTurbo: true, straightFrom: 7 }, strength: 'Turbos push it two squares from speed 3', weakness: 'From speed 7, changes across or down but not both' },
  formula: { traits: { brakeFrom: 7, straightFrom: 6, crash: 'heavy' }, strength: 'Can brake by two from speed 7', weakness: 'From speed 6, changes across or down but not both. Misses its full speed in turns after a crash' },
};

export const PART_CHARACTERS: Readonly<Record<PartId, Character>> = {
  engine: { strength: 'Turbos push two squares from speed 3', weakness: 'One more missed turn after a crash' },
  brakes: { strength: 'Brakes by two from speed 7, or from 6 on the Formula car', weakness: 'From speed 7, changes across or down but not both' },
  tires: { strength: 'Steers freely on oil and gravel', weakness: 'Top speed one lower, and never above 7' },
  cage: { strength: 'Crashes cost less: half your speed becomes a third, and full speed becomes half', weakness: 'Top speed one lower, and never above 8' },
};

export const characterOf = (car: CarId): Character | null => CHARACTERS[car] ?? null;

/** The cars that are worth picking for how they drive. The others drive like the classic one. */
export const DIFFERENT_CARS: readonly CarId[] = ['classic', ...(Object.keys(CHARACTERS) as CarId[])];

const slower = (traits: Traits, limit: number): number => Math.min((traits.topSpeed ?? Infinity) - 1, limit);

const FITTED: Readonly<Record<PartId, (traits: Traits) => Traits>> = {
  engine: (t) => ({ ...t, strongTurbo: true, missMore: 1 }),
  brakes: (t) => ({ ...t, brakeFrom: t.brakeFrom ? t.brakeFrom - 1 : 7, straightFrom: Math.min(t.straightFrom ?? Infinity, 7) }),
  tires: (t) => ({ ...t, grip: true, topSpeed: slower(t, 7) }),
  cage: ({ crash, ...t }) => ({ ...t, ...(crash !== 'heavy' && { crash: 'light' }), topSpeed: slower(t, 8) }),
};

export const traitsOfBuild = ({ car, parts }: Build): Traits =>
  PARTS.filter((p) => parts.includes(p.id)).reduce((traits, { id }) => FITTED[id](traits), CHARACTERS[car]?.traits ?? {});

/** What a build is good at, in a form that can be compared. */
function strengths(build: Build): string {
  const { grip, strongTurbo, brakeFrom = Infinity, topSpeed = Infinity, crash } = traitsOfBuild(build);
  return JSON.stringify([grip, strongTurbo, brakeFrom <= topSpeed && brakeFrom, crash]);
}

/** Whether every upgrade does something for this car. One that the car does not need would only slow it down. */
export const isUseful = ({ car, parts }: Build): boolean =>
  parts.length <= SLOTS && new Set(parts).size === parts.length
  && parts.every((part) => strengths({ car, parts }) !== strengths({ car, parts: parts.filter((p) => p !== part) }));

/** The build for another car, without the upgrades that would do nothing for it. */
export const withCar = ({ parts }: Build, car: CarId): Build =>
  ({ car, parts: parts.reduce<PartId[]>((kept, part) => (isUseful({ car, parts: [...kept, part] }) ? [...kept, part] : kept), []) });

/** Every build there is, leaving out cars that drive like the classic one. */
export const BUILDS: readonly Build[] = DIFFERENT_CARS.flatMap((car) => {
  const pairs = PARTS.flatMap((a, i) => PARTS.slice(i + 1).map((b) => [a.id, b.id]));
  return [[], ...PARTS.map((p) => [p.id]), ...pairs].map((parts) => ({ car, parts })).filter(isUseful);
});
