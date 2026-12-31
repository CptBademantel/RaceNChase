# Accounts, friends and ratings

"Log in" in the header bar creates an account with a name and a PIN of six digits. It is optional, except on an invite-only server. Seats and tracks of an account can be used on every device that is logged in to it, and guests keep theirs on their device. A new account takes over what its device did as a guest.

| | Guests | With an account |
| --- | --- | --- |
| Create, join and watch races, also against AI cars and own best runs | yes | yes |
| Join a tournament | yes | yes |
| Host a tournament | no | yes |
| Garage, cars that drive differently and upgrades | no | yes |
| Save drawn tracks | no | yes |
| Write in the chat | no, only read | yes |
| Friends, invites and ratings | no | yes |

- **PINs** are stored as salted hashes. After five wrong PINs in a row an account takes no login for a minute, and every further wrong one doubles that, up to a day. A device that was logged in to the account before has a count of its own, so strangers cannot lock its owner out. An address can send 20 wrong PINs an hour if the server knows addresses, and the server checks at most 30 PINs a minute from new devices.
- **Logins** hang on a random secret that every device gets anew when it logs in. The database holds only hashes of these, and guests are saved under a key that their device's secret cannot be found from. So a copy of the database lets nobody in without a PIN.
- **Admins** find "Reports, invites and players" in the account window. They make and cancel invite links, which work once within 7 days, and block accounts. They can also make somebody else an admin and take that away again. There is always at least one.
- **A forgotten PIN** is replaced with a link from an admin, "New PIN" next to the name. It also helps somebody who is locked out. The person who runs the server can print a new PIN as well, which is the only way for an admin: `docker compose exec game node server/reset-pin.ts "Name"`. Any new PIN logs the account out on all other devices within seconds and cancels an open link for it. Making somebody an admin cancels that link too.
- **Deleting an account** is in the account window and asks for the PIN. It removes the name, PIN, settings, friends, ratings, best runs, garage and races alone. Races with others stay as "Deleted player", and so do drawn tracks, which nobody can change any more. Backups keep a copy until they are too old and get deleted.
- **The theme and the last choice of zones** are saved with the account and restored on every device that logs in. An account that has not chosen any yet takes over those of the browser.
- **Friends** are added by name and have to accept. They see each other's ratings and whether they are online or in a race, and can invite each other from the lobby.
- **Ratings** work like Elo in chess, start at 1200, and are separate for Rapid, Blitz and Bullet. With more than two cars, a race counts as a win against everyone behind and a loss against everyone ahead, divided by the number of opponents. The first 10 races count double.
- **A race is rated** when it has a time limit, the host ticked "Rated", and every car belongs to an account on its own device. It starts only when everyone has it open. Races without a limit never count, since moves can be undone there and a losing player could simply stop.
- **The start page** shows which friends are online, their invites and friend requests.

## Limits on a public server

They only count where the server knows addresses, which is behind a proxy with `BEHIND_PROXY=yes`. A home counts as one address.

- **New accounts:** 8 an hour from one address, and 60 in ten minutes from everywhere. Invite links do not count for the first.
- **New races:** 100 in ten minutes from one address.
- **Messages and connections:** 1500 messages a minute and 40 open pages from one address, 300 messages a minute from one player, and 2000 open pages in total.
- **What guests leave behind:** races without anybody who has an account are deleted 30 days after the last move, best runs of guests after a year, and reports that no admin has dealt with after 90 days.
