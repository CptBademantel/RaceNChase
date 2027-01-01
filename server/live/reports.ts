import { UserError } from '../errors.ts';
import { mayWatch } from '../races/watching.ts';
import { requireAccount, type Handlers, type Live } from './live.ts';
import { requireAdmin } from './admin.ts';

/** Reports of one account that no admin has looked at yet. */
const MAX_OPEN_REPORTS = 20;
const GONE = 'That is already gone.';

/** Lets players tell the admins about bad messages and names, and the admins do something about it. */
export function reportMessages(live: Live): Handlers<'reportLine' | 'reportNames' | 'dismissReport' | 'deleteReported'> {
  const { clients, store } = live;

  const requireFewReports = async (reporter: number): Promise<void> => {
    if (await store.reports.countBy(reporter) >= MAX_OPEN_REPORTS) throw new UserError('You have many open reports. Wait until an admin has looked at them.');
  };

  /** Everything at a race or tournament that somebody could have named badly. */
  const namesAt = async (code: string, token: string): Promise<string> => {
    const race = await store.races.find(code);
    if (race && mayWatch(race, token, await live.friendsOf(token))) return [race.track.name, ...race.seats.map((s) => s.name)].join(', ');
    const cup = await store.tournaments.find(code);
    if (!cup) throw new UserError(GONE);
    return [cup.name, ...cup.tracks.map((t) => t.name), ...cup.entrants.map((e) => e.name)].join(', ');
  };

  /** Takes everyone off the screen of a race or tournament that has been deleted. */
  const sendOut = (codes: ReadonlySet<string>): void => {
    for (const c of clients) {
      if (!c.token || c.code === null || !codes.has(c.code)) continue;
      Object.assign(c, { code: null, tournament: null });
      live.send(c, { type: 'closed' });
      live.send(c, { type: 'error', message: 'An admin has deleted this.' });
    }
  };

  return {
    reportLine: async (m, by) => {
      const reporter = requireAccount(by, 'Log in to report something.');
      const line = await store.chat.find(m.line);
      // Only what is on the screen, so that nobody can report their way through all chats.
      if (!line || line.race !== by.client.code) throw new UserError(GONE);
      if (line.account === reporter) throw new UserError('You wrote that yourself.');
      await requireFewReports(reporter);
      await store.reports.add({ code: line.race, line: m.line, text: `${line.name}: ${line.text}`, writer: line.account, reporter, at: Date.now() });
      live.send(by.client, { type: 'reported' });
    },
    reportNames: async (m, by) => {
      const reporter = requireAccount(by, 'Log in to report something.');
      await requireFewReports(reporter);
      await store.reports.add({ code: m.code, line: null, text: await namesAt(m.code, by.token), writer: null, reporter, at: Date.now() });
      live.send(by.client, { type: 'reported' });
    },
    dismissReport: async (m, by) => {
      await requireAdmin(live, by);
      await store.reports.delete(m.id);
    },
    deleteReported: async (m, by) => {
      await requireAdmin(live, by);
      const report = await store.reports.find(m.id);
      if (!report) throw new UserError(GONE);
      const { code, line } = report;
      if (line !== null) {
        await store.together(async (inside) => {
          await inside.chat.delete(line);
          await inside.reports.delete(m.id);
        });
        for (const c of clients) if (c.token && c.code === code) live.send(c, { type: 'unsaid', code, line });
        return;
      }
      const cup = (await store.tournaments.find(code)) ?? null;
      const codes = new Set([code, ...(cup?.rounds.flat().flatMap((heat) => heat.code ?? []) ?? [])]);
      await store.together(async (inside) => {
        for (const race of codes) {
          await inside.races.delete(race);
          await inside.reports.deleteAt(race);
        }
        await inside.tournaments.delete(code);
      });
      sendOut(codes);
      return live.refreshLists();
    },
  };
}
