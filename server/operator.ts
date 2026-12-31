import type { Operator } from './legal.ts';

/** Who runs this server, out of its settings. Null when none are set. Throws when something is missing, since half an imprint is of no use. */
export function operatorFrom(settings: Readonly<Record<string, string | undefined>>): Operator | null {
  const get = (name: string): string => settings[`OPERATOR_${name}`]?.trim() ?? '';
  const needed = ['NAME', 'ADDRESS', 'EMAIL'];
  const missing = needed.filter((name) => get(name) === '');
  if (missing.length === needed.length) return null;
  if (missing.length > 0) throw new Error(`The imprint needs ${missing.map((name) => `OPERATOR_${name}`).join(' and ')} too.`);
  return { name: get('NAME'), address: get('ADDRESS').split(',').map((line) => line.trim()).filter(Boolean), email: get('EMAIL'), hoster: get('HOSTER') || null };
}
