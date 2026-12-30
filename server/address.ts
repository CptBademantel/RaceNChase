import { isIPv4, isIPv6 } from 'node:net';

/**
 * Where a connection comes from, out of the header that a proxy adds. Only the last entry is from our own proxy,
 * since anyone can send the header along with whatever they like in it. One home has a whole block of IPv6
 * addresses, so those are cut to the part that stays the same.
 */
export function addressOf(header: string | string[] | undefined): string | null {
  const last = String(header ?? '').split(',').at(-1)!.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  if (isIPv4(last)) return last;
  if (!isIPv6(last)) return null;
  const [start = '', end] = last.split('%')[0]!.toLowerCase().split('::');
  const before = start === '' ? [] : start.split(':');
  const after = end ? end.split(':') : [];
  const groups = [...before, ...Array<string>(end === undefined ? 0 : Math.max(0, 8 - before.length - after.length)).fill('0'), ...after];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}
