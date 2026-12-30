/**
 * The version of the driving rules. A saved race is a list of choices, and only the rules it was driven with
 * turn them into the same race again. So raise this by one with every change that makes any choice end
 * differently. tests/saved-race.test.ts fails when that was forgotten. Races and best runs from before
 * the change stay in the database but are no longer shown.
 */
export const RULES_VERSION: number = 1;
