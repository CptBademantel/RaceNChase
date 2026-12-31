import type { CarId, DeedCounts, Look, PartId } from '../garage.ts';

/** The look and upgrades an account has chosen, and what it has done to unlock others. */
export interface GarageView {
  readonly look: Look;
  readonly parts: readonly PartId[];
  readonly deeds: DeedCounts;
}

/** Messages from the browser. */
export type GarageRequest =
  /** Takes another car, trail or pair of upgrades. What is left out stays as it is, but upgrades that do nothing for a new car are taken out. */
  | ({ readonly type: 'chooseLook'; readonly parts?: readonly PartId[] } & Readonly<Partial<Look>>)
  /** Puts one of this device's cars together for a race in which everyone can take any car, before the start. */
  | { readonly type: 'setBuild'; readonly seat: number; readonly car: CarId; readonly parts: readonly PartId[] };
