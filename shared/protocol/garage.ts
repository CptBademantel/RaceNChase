import type { DeedCounts, Look } from '../garage.ts';

/** The look an account has chosen, and what it has done to unlock others. */
export interface GarageView {
  readonly look: Look;
  readonly deeds: DeedCounts;
}

/** Messages from the browser. */
export type GarageRequest =
  /** Takes another car or trail. What is left out stays as it is. */
  { readonly type: 'chooseLook' } & Readonly<Partial<Look>>;
