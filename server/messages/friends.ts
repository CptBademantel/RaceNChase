import type { FriendRequest } from '../../shared/protocol.ts';
import type { ParsersOf } from './form.ts';

export const friendsParsers: ParsersOf<FriendRequest> = {
  addFriend: (m) => typeof m.name === 'string' ? { type: 'addFriend', name: m.name } : null,
  removeFriend: (m) => typeof m.name === 'string' ? { type: 'removeFriend', name: m.name } : null,
  invite: (m) => typeof m.name === 'string' ? { type: 'invite', name: m.name } : null,
  declineInvite: (m) => typeof m.code === 'string' ? { type: 'declineInvite', code: m.code } : null,
};
