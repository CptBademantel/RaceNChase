import type { Live } from './live.ts';

/** Takes the secrets of devices out of the records of older versions, once this version has proven itself. */
export interface GuestScreens {
  readonly stopCarryingOver: () => void;
}

export function guestScreens(live: Live): GuestScreens {
  const { guests } = live;
  const carryOver = async (): Promise<void> => {
    await guests.carryOver();
    // Every guest who is here now goes by the new key, and those whose login has ended see that.
    await live.identify();
  };
  const timer = guests.isDone ? undefined : setTimeout(() => void live.inTurn(carryOver).catch(live.report), live.guestIdsAfter);
  return { stopCarryingOver: () => clearTimeout(timer) };
}
