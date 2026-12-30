import type { AdminView } from '../../shared/protocol.ts';
import { ownerKey } from '../accounts.ts';
import { UserError } from '../errors.ts';
import { requireAccount, type Handlers, type Live, type Visitor } from './live.ts';

/** What admins see in their account window. */
export interface AdminScreens {
  readonly viewAdmin: (online: { has: (owner: string) => boolean }) => Promise<AdminView>;
}

export function adminScreens(live: Live): AdminScreens {
  const { accounts } = live;

  const viewAdmin = async (online: { has: (owner: string) => boolean }): Promise<AdminView> => {
    const { invites, accounts: everyone } = await accounts.overview();
    return {
      links: invites.map((i) => ({ id: i.id, kind: i.account === null ? 'account' : 'pin', note: i.note, expiresAt: i.expiresAt })),
      players: everyone.map((a) => ({ name: a.name, online: online.has(ownerKey(a.id)), admin: a.admin, blocked: a.blocked })),
    };
  };

  return { viewAdmin };
}

export function adminMessages(live: Live): Handlers<'makeLink' | 'makePinLink' | 'cancelLink' | 'block' | 'setAdmin'> {
  const requireAdmin = async (by: Visitor): Promise<void> => {
    if (!(await live.store.accounts.find(requireAccount(by)))?.admin) throw new UserError('Only an admin can do that.');
  };
  return {
    makeLink: async (m, by) => {
      await requireAdmin(by);
      const made = await live.accounts.invite(m.note);
      return live.send(by.client, { type: 'link', kind: 'account', note: m.note, ...made });
    },
    makePinLink: async (m, by) => {
      await requireAdmin(by);
      const { link, expiresAt, name } = await live.accounts.pinLink(m.name);
      return live.send(by.client, { type: 'link', kind: 'pin', note: name, link, expiresAt });
    },
    cancelLink: async (m, by) => {
      await requireAdmin(by);
      return live.accounts.cancelInvite(m.id);
    },
    setAdmin: async (m, by) => {
      await requireAdmin(by);
      await live.accounts.setAdmin(m.name, m.admin);
    },
    block: async (m, by) => {
      await requireAdmin(by);
      await live.accounts.block(m.name, m.blocked);
      return live.identify();
    },
  };
}
