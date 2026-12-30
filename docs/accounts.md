# Accounts, friends and ratings

"Log in" in the header bar creates an account with a name and a PIN of six digits. It is optional, except on an invite-only server. Seats and tracks of an account can be used on every device that is logged in to it, and guests keep theirs on their device. A new account takes over what its device did as a guest.

- **PINs** are stored as salted hashes. After five wrong PINs in a row an account takes no login for a minute, and every further wrong one doubles that, up to a day. A device that was logged in to the account before has a count of its own, so strangers cannot lock its owner out. An address can send 20 wrong PINs an hour if the server knows addresses, and the server checks at most 30 PINs a minute from new devices.
- **Admins** find "Invites and players" in the account window. They make and cancel invite links, which work once within 7 days, and block accounts.
- **A forgotten PIN** is replaced with a link from an admin, "New PIN" next to the name. It also helps somebody who is locked out. The person who runs the server can also print a new PIN: `docker compose exec game node server/reset-pin.ts "Name"`
- **Friends** are added by name and have to accept. They see each other's ratings and whether they are online or in a race, and can invite each other from the lobby.
- **Ratings** work like Elo in chess, start at 1200, and are separate for Rapid, Blitz and Bullet. With more than two cars, a race counts as a win against everyone behind and a loss against everyone ahead, divided by the number of opponents. The first 10 races count double.
- **A race is rated** when it has a time limit, the host ticked "Rated", and every car belongs to an account on its own device. It starts only when everyone has it open. Races without a limit never count, since moves can be undone there and a losing player could simply stop.
- **The start page** shows which friends are online, their invites and friend requests.
