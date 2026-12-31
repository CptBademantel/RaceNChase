import type { AdminView } from '../../shared/protocol.ts';
import { ownerKey } from '../accounts.ts';
import { UserError } from '../errors.ts';
import { requireAccount, type Handlers, type Live, type Visitor } from './live.ts';

/** What admins see in their account window. */
export interface AdminScreens {
  readonly viewAdmin: (online: { has: (owner: string) => boolean }, search: string) => Promise<AdminView>;
}

/** How many reports and players an admin sees at once. */
const SHOWN = 50;

export async function requireAdmin(live: Live, by: Visitor): Promise<void> {
  if (!(await live.store.accounts.find(requireAccount(by)))?.admin) throw new UserError('Only an admin can do that.');
}

export function adminScreens(live: Live): AdminScreens {
  const { accounts, store } = live;

  const viewAdmin = async (online: { has: (owner: string) => boolean }, search: string): Promise<AdminView> => {
    const invites = await store.invites.all(Date.now());
    const found = await accounts.search(search, SHOWN);
    return {
      links: invites.map((i) => ({ id: i.id, kind: i.account === null ? 'account' : 'pin', note: i.note, expiresAt: i.expiresAt })),
      reports: (await store.reports.oldest(SHOWN)).map(({ line, ...r }) => ({ ...r, isLine: line !== null })),
      playerCount: await store.accounts.count(),
      players: found.map((a) => ({ name: a.name, online: online.has(ownerKey(a.id)), admin: a.admin, blocked: a.blocked })),
    };
  };

  return { viewAdmin };
}

export function adminMessages(live: Live): Handlers<'makeLink' | 'makePinLink' | 'cancelLink' | 'block' | 'setAdmin' | 'findPlayers'> {
  return {
    makeLink: async (m, by) => {
      await requireAdmin(live, by);
      const made = await live.accounts.invite(m.note);
      return live.send(by.client, { type: 'link', kind: 'account', note: m.note, ...made });
    },
    makePinLink: async (m, by) => {
      await requireAdmin(live, by);
      const { link, expiresAt, name } = await live.accounts.pinLink(m.name);
      return live.send(by.client, { type: 'link', kind: 'pin', note: name, link, expiresAt });
    },
    /** The list comes with the news about the account, which goes out after every message. */
    findPlayers: (m, by) => void (by.client.playerSearch = m.text),
    cancelLink: async (m, by) => {
      await requireAdmin(live, by);
      return live.accounts.cancelInvite(m.id);
    },
    setAdmin: async (m, by) => {
      await requireAdmin(live, by);
      await live.accounts.setAdmin(m.name, m.admin);
    },
    block: async (m, by) => {
      await requireAdmin(live, by);
      await live.accounts.block(m.name, m.blocked);
      return live.identify();
    },
  };
}
