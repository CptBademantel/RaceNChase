/** A code that a Garmin watch shows until somebody logs it in. */
export const GARMIN_CODE_LENGTH = 6;

/** Messages from the browser. */
export type GarminRequest =
  /** Logs the watch that shows this code in to the account of this browser. */
  | { readonly type: 'linkGarmin'; readonly code: string };

/** Messages from the server. */
export type GarminNews =
  | { readonly type: 'garminLinked' };
