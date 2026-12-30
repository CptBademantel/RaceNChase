# RaceNChase

A turn-based racing game on graph paper, played in the browser and hosted on your own network. Your car keeps its speed, and each turn you can change it by at most one square in each direction.

## Run it

Get the code, then run the setup script in its folder:

| System | Command |
| --- | --- |
| Arch Linux, macOS | `./setup.sh` |
| Windows | Double-click `setup.bat` |

It installs Docker if that is missing, starts the game and prints the addresses to open. On macOS it needs [Homebrew](https://brew.sh) to install Docker. On Windows it may ask you to restart once and run it again. Run the script again after pulling a new version.

If Docker is already running, `docker compose up -d --build` does the same. The game uses port 3000. To change that, put `PORT=8080` in a file named `.env` in this folder.

### Saved data

All data is in a PostgreSQL database, which runs in a second container and keeps its files in the `race-n-chase-postgres` volume, so it survives updates. `docker compose down` keeps it, `docker compose down -v` deletes it.

Older versions saved to a SQLite file in the `race-n-chase-data` volume. The first start of this version copies its races and tracks to PostgreSQL. The file stays there as a backup.

To make a backup, and to load it into an empty database:

```
docker compose exec -T database pg_dump -U race race > backup.sql
docker compose exec -T database psql -U race race < backup.sql
```

### On a server on the internet

There the game is invite-only. Without logging in, visitors see a login page and nothing else. `deploy/setup.sh` sets up a server with Ubuntu or Debian: Docker, https with a certificate that renews itself, a firewall, and a backup every night. One core and 2 GB of memory are enough.

1. Get a domain or subdomain and add an A record with the address of the server.
2. Log in to the server as root and make a key that can only read this repository:
   ```
   apt update && apt install -y git
   ssh-keygen -t ed25519 -N "" -f ~/.ssh/race-n-chase
   cat ~/.ssh/race-n-chase.pub
   ```
3. Add the line it prints as a deploy key in the settings of the repository on GitHub, without write access.
4. Get the code and set everything up, with your own domain at the end:
   ```
   git clone -c core.sshCommand="ssh -i ~/.ssh/race-n-chase" git@github.com:CptBademantel/RaceNChase.git /opt/race-n-chase
   /opt/race-n-chase/deploy/setup.sh play.example.com
   ```
5. Open the link that it prints at the end to create the admin account.

If the provider has a firewall of its own, open the ports 80 and 443 there too.

| To do this | Run this in `/opt/race-n-chase` |
| --- | --- |
| Update to the newest version | `deploy/update.sh` |
| Save the database now | `deploy/backup.sh` |
| Put a backup back | `deploy/restore.sh FILE` |
| Get a new admin link | `docker compose exec game node server/admin.ts` |
| Make an account an admin | `docker compose exec game node server/admin.ts "Name"` |
| See what the game reports | `docker compose logs game` |

An update saves the database first, and the old version comes back if the new one does not start. Backups are in `/var/backups/race-n-chase`, the newest 14 of each kind. They are on the same machine, so copy one elsewhere now and then.

### Without Docker

You need [Node.js](https://nodejs.org) 22.18 or newer and a PostgreSQL database:

```
npm ci
npm run build
DATABASE_URL=postgres://user:password@localhost:5432/race npm start
```

These settings are for running it without Docker:

| Setting | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port for the page and the live connection |
| `HOST` | `0.0.0.0` | Address to listen on. Use `127.0.0.1` to allow only this machine. |
| `DATABASE_URL` | none, required | The PostgreSQL database for all data |
| `INVITE_ONLY` | `no` | With `yes`, nobody gets in without an account, and a new account needs an invite |
| `BEHIND_PROXY` | `no` | With `yes`, takes the address of a visitor from `X-Forwarded-For`, to limit wrong PINs per address. Only for a server that cannot be reached except through your proxy. |
| `PUBLIC_URL` | `http://localhost:3000` | Address for the link that `server/admin.ts` prints |
| `DATA_DIR` | `data` | Folder with the SQLite file of an older version, if there is one |

Unless `INVITE_ONLY` is on, nobody needs an account: anyone who can reach the server can create and join races, and watch those that allow it. With Docker, put `INVITE_ONLY=yes` in `.env`. Open the game to the internet only with https, so PINs cannot be read on the way. Behind a reverse proxy, let the proxy pass WebSocket connections for `/ws`.

## Rules

Players find these under "Rules" in the header bar. That text is in `client/rules.ts`.

- Each turn a car repeats its last move, changed by -1, 0 or +1 across and down.
- A move that crosses a wall is a crash. Touching a wall is fine. The car goes back to where it was, stops, and misses half its crash speed in turns, rounded up.
- Oil, gravel and turbo zones change the next move of a car whose move ended in them. See [Zones](#zones).
- A car cannot land on or pass exactly through a point that another car is on.
- AI opponents play by the same rules. Easy and medium keep to a top speed of 3 and 4, and hard takes the quickest route it can find. Perfect knows the fewest turns to the finish from every point at every speed, and looks several moves ahead to block other cars and avoid being blocked.
- Crossing the line backwards takes a lap away.
- When a car finishes, the round is played out. The car farthest past the line wins.

## Zones

A zone counts when a move ends in it, edge included. Driving through one has no effect. Where zones overlap, the one on top counts.

| Zone | The next move |
| --- | --- |
| Oil | Is the same as the last one. A car that stands still can set off as usual. |
| Gravel | Has to be at least one square slower, down to speed 1. |
| Turbo | Is pushed one square along the arrows, on top of the usual change by -1, 0 or +1. |

Oil and gravel only take choices away, so they never make a lap quicker. A slide into another car is a crash, just like being boxed in.

Each kind can be switched off when you create a race. All built-in tracks have all three. The rules are in `shared/rules/steering.ts`, and the server, the browser and the AI all use them from there.

## Time

Pick a time mode when you create a race:

| Mode | Clock at the start | Added after every turn |
| --- | --- | --- |
| No limit | | |
| Rapid | 60 seconds | 10 seconds |
| Blitz | 30 seconds | 5 seconds |
| Bullet | 10 seconds | 2 seconds |

- The clock never fills above its starting time, so a mode feels the same on short and long tracks.
- When your time runs out, your car keeps its speed for that turn, even into a wall. If another car or gravel rules that out, it takes the slowest safe move instead.
- AI cars have no clock. People who share a screen each have their own.
- A disconnected player's clock keeps running while somebody else in the race is there. It pauses when all players have left the race page or everyone has run out of time for three rounds in a row.
- Moves cannot be taken back in a race against the clock.

While you wait for the others you can plan your next move, in every mode. It is made as soon as your turn comes. Pick it again to cancel. If another car is in the way by then, the plan is dropped and you choose as usual. This needs a device with one player on it.

The times are in `shared/rules/time.ts`.

## Accounts, friends and ratings

"Log in" in the header bar creates an account with a name and a PIN of six digits. It is optional, except on an invite-only server. Seats and tracks of an account can be used on every device that is logged in to it, and guests keep theirs on their device. A new account takes over what its device did as a guest.

- **PINs** are stored as salted hashes. After five wrong PINs in a row an account takes no login for a minute, and every further wrong one doubles that, up to a day. A device that was logged in to the account before has a count of its own, so strangers cannot lock its owner out. An address can send 20 wrong PINs an hour if the server knows addresses, and the server checks at most 30 PINs a minute from new devices.
- **Admins** find "Invites and players" in the account window. They make and cancel invite links, which work once within 7 days, and block accounts.
- **A forgotten PIN** is replaced with a link from an admin, "New PIN" next to the name. It also helps somebody who is locked out. The person who runs the server can also print a new PIN: `docker compose exec game node server/reset-pin.ts "Name"`
- **Friends** are added by name and have to accept. They see each other's ratings and whether they are online or in a race, and can invite each other from the lobby.
- **Ratings** work like Elo in chess, start at 1200, and are separate for Rapid, Blitz and Bullet. With more than two cars, a race counts as a win against everyone behind and a loss against everyone ahead, divided by the number of opponents. The first 10 races count double.
- **A race is rated** when it has a time limit, the host ticked "Rated", and every car belongs to an account on its own device. It starts only when everyone has it open. Races without a limit never count, since moves can be undone there and a losing player could simply stop.

## Best runs

Every finish is a run. The best one of each account, or of each device for guests, is saved and can be raced as a ghost from the start page. Friends can race each other's.

- **What is compared:** the drawing of the track, the zones that were on, and the laps. A track that is changed later starts without best runs.
- **What decides:** the fewest turns, then the distance past the line.
- **What counts:** every finish, in any time mode, with or without other cars and undo. Other cars can only cost turns, and the same moves always lead to the same place, so an undo gains no more than starting again. Guests who share the screen of an account and AI cars are not saved.
- **Starting points:** whoever races a ghost starts from the same point as the ghost, because on some tracks that is worth a turn.

Finished races against a ghost are not listed, and unfinished ones are deleted after a week without a move.

## Tournaments

"New tournament" on the start page sets one up, for 2 to 16 players. Others join with the link or the code, or by invite from a friend, and the host can add AI cars.

- **Championship:** everyone races in every round, one round per track. A race gives 5, 3, 2 and 1 points by place. With more than four players a round is split into several races, drawn so that everyone meets as many others as possible. The most points win, then the most races won. Players who are still level share the place.
- **Knockout:** duels, and the winner goes on. The draw is random, and players without an opponent get a free pass in the first round. After a draw the car that started second goes on.
- Every player needs their own device, because the races of a round run at the same time.
- The host picks which [zones](#zones) are on the tracks. They are the same in every race.
- There is always a time limit. The clocks run while any player of the tournament is there, and rest when all have gone, so it can go on another day.
- The host starts each round. While the host is away, any other player can.
- A race starts when all its players are there, or after 3 minutes without the missing ones. Whoever runs out of time three turns in a row is out of that race, and the car rolls on by itself. When one car is left, it wins.
- Whoever leaves keeps their points but does not race again. The host can remove players.
- Races between accounts can be rated. A race that somebody missed from the start does not count, but giving up in the middle of one does.

The rules are in `shared/rules/tournament.ts`, and `server/tournaments.ts` runs them.

## Watching

Races that somebody is playing right now are listed on the start page under "Watch live". Opening the link or code of a running race works too. While a friend is racing, your friends list has a "Watch" button.

The host chooses in the lobby who can watch: everyone, friends of the players, or only the players. Once it starts, the race is hidden from everyone else. Friends of any player count, and they have to be logged in.

Players see how many are watching. Spectators never see planned moves, and they have no effect on turns, clocks or the pause when all players have left.

## Colors and scores

Everyone picks a color for their cars in the lobby. The bar above the board lists the cars in running order, with lap, speed, turns, how much of the race is done, and wins. Wins add up over rematches, and a draw counts for everyone in it.

## Tracks

Twelve tracks come with the game. Big Oval, First Loop and Twin Hairpins are made up. Martinsville and Daytona Oval are NASCAR ovals, and Monaco, Monza, Silverstone, Bathurst, Le Mans, Spa-Francorchamps and the Nürburgring Nordschleife are road circuits. They follow the shape of the real ones loosely, not to scale. A lap of the Nordschleife takes about 90 turns, three times as many as Big Oval.

"Draw your own track" on the start page opens the editor. Click the paper to place the corners of the outer wall, then the inner wall, then the start line. After that you can add oil, gravel and turbo zones, which may reach over the walls. Click a zone to change it, remove it or turn its arrows. Saved tracks are on the server, so everyone can race on them, but only the account or browser that drew a track can change or delete it. "Save as file" and "Open file" move tracks between servers.

The paper can be up to 120 by 80 squares. The editor refuses walls that cross, a start line with room for fewer than two cars, tracks no car can get around, and zones that could trap a car.

## Themes

Each browser picks its own theme under "Settings" in the header bar, where every theme shows a small preview. There are twelve, each with its own moving background. The backgrounds stand still when the system asks for reduced motion.

To add a theme, copy a block in `client/themes.css` and give it a new name, add a scene with that name to `client/scenes.css`, and add the name to the list in `client/theme.ts`. The pictures in the scenes are in `client/scenes/`. The tests check that the colors are readable and that scenes only move in ways that are cheap to draw. Other settings go into the list in `client/header.ts`.

## Code

- `shared/` holds the rules, the tracks and the message types. Server and browser run the same rules.
- `server/` checks every move, stores races and keeps all devices in step.
- `client/` draws the page.

`npm run dev` starts a server that reloads on changes and needs `DATABASE_URL` too. `npm test` runs the tests with a PostgreSQL of their own, and `npm run typecheck` checks the types.

GitHub runs all of this on every pull request and on `master`, and also starts the game in Docker. The steps are in `.github/workflows/checks.yml`.
