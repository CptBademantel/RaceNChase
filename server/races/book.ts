import { randomInt } from 'node:crypto';
import { RULES_VERSION } from '../../shared/rules/version.ts';
import { UserError } from '../errors.ts';
import type { RaceRecord, Store } from '../store.ts';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Where races are looked up and saved. */
export class RaceBook {
  readonly #store: Store;

  constructor(store: Store) {
    this.#store = store;
  }

  async get(code: string): Promise<RaceRecord> {
    const race = await this.#store.races.find(code.toUpperCase());
    if (!race) {
      throw new UserError(await this.#store.races.hasOtherRules(code.toUpperCase()) ? 'The driving rules have changed since this race, so it cannot be shown any more.' : 'There is no race with that code.');
    }
    return race;
  }

  async save(race: RaceRecord): Promise<RaceRecord> {
    // Races with other rules are never found, so whatever gets here is driven with those of now.
    const saved = { ...race, rules: RULES_VERSION, updatedAt: Date.now() };
    await this.#store.races.save(saved);
    return saved;
  }

  async freeCode(): Promise<string> {
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
      if (!(await this.#store.isCodeTaken(code))) return code;
    }
  }
}
