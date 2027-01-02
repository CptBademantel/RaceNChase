<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="Race n Chase" width="480">
  </picture>
</h1>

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
docker compose exec -T database pg_dump -U race race > ~/race-n-chase.sql
docker compose exec -T database psql -U race race < ~/race-n-chase.sql
```

Keep it outside of the folder with the code, as here, and to yourself: it holds everything, also the hashes of PINs. On Linux and macOS, `chmod 600 ~/race-n-chase.sql` keeps other users of the computer out.

### On a server on the internet

There the game is invite-only until you [open it for everybody](docs/public.md). Without logging in, visitors see a login page and nothing else. `deploy/setup.sh` sets up a server with Ubuntu or Debian: Docker, https with a certificate that renews itself, a firewall, and a backup every night. One core and 2 GB of memory are enough.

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
   To make further addresses lead to the first one, add them behind it: `deploy/setup.sh example.com www.example.com`. Each needs an A record.
5. Open the link that it prints at the end to create the admin account.

If the provider has a firewall of its own, open the ports 80 and 443 there too.

| To do this | Run this in `/opt/race-n-chase` |
| --- | --- |
| Let GitHub install every new release, see [Releases](docs/releases.md) | `deploy/allow-releases.sh` |
| Update to the newest version, released or not | `deploy/update.sh` |
| Save the database now | `deploy/backup.sh` |
| Copy the newest backup to your computer, see [Backups](docs/backups.md) | `deploy/fetch-backup.sh root@SERVER`, on your computer |
| Open the game for everybody, or close it again, see [Open to everybody](docs/public.md) | `deploy/visitors.sh everyone` or `deploy/visitors.sh invited` |
| Put a backup back | `deploy/restore.sh FILE` |
| Get a new admin link | `docker compose exec game node server/admin.ts` |
| Make an account an admin | `docker compose exec game node server/admin.ts "Name"` |
| See what the game reports | `docker compose logs game` |

An update saves the database first, and the old version comes back if the new one does not start. Backups are in `/var/backups/race-n-chase`, the newest 14 of each kind. They are on the same machine, so let a computer at home [fetch copies](docs/backups.md).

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
| `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_EMAIL`, `OPERATOR_HOSTER` | none | Who runs the server, for the [imprint](docs/public.md) |
| `DATA_DIR` | `data` | Folder with the SQLite file of an older version, if there is one |

Unless `INVITE_ONLY` is on, nobody needs an account: anyone who can reach the server can create and join races, and watch those that allow it. So before you share a copy on your own computer with others, for example through ngrok, turn it on: with Docker, put `INVITE_ONLY=yes` in `.env` and run `docker compose up -d`. Open the game to the internet only with https, so PINs cannot be read on the way. Behind a reverse proxy, let the proxy pass WebSocket connections for `/ws`.

## Playing

| About | In short |
| --- | --- |
| [Rules](docs/rules.md) | How cars move, crash and win, and what the AI levels do |
| [Zones](docs/zones.md) | Oil, gravel and turbo |
| [Lobby](docs/lobby.md) | Changing the settings before the start |
| [After a race](docs/after-a-race.md) | Rematch, lobby and main screen |
| [Leaving](docs/leaving.md) | What happens when a player leaves a race |
| [Time](docs/time.md) | Time limits, clocks and planning ahead |
| [Accounts, friends and ratings](docs/accounts.md) | PINs, admins, invites and rated races |
| [Best runs](docs/best-runs.md) | Racing against ghosts |
| [Garage](docs/garage.md) | Cars, trails and upgrades to unlock |
| [Cars and upgrades](docs/upgrades.md) | Races in which cars drive differently |
| [Tournaments](docs/tournaments.md) | Championship and knockout |
| [Garmin watch](docs/garmin.md) | Racing from the wrist |
| [Reports](docs/reports.md) | What admins can do about bad messages and names |
| [Watching](docs/watching.md) | Who can watch a race |
| [Chat](docs/chat.md) | Talking at a race |
| [Colors and scores](docs/colors.md) | Car colors and wins |
| [Tracks](docs/tracks.md) | The built-in tracks and the editor |
| [Releases](docs/releases.md) | Version numbers, and how a release gets on the server |
| [Themes](docs/themes.md) | Looks, and how to add one |
| [Sound](docs/sound.md) | Effects and music, and where to change them |

## Code

- `shared/` holds the rules, the tracks and the message types. Server and browser run the same rules.
- `server/` checks every move, stores races and keeps all devices in step.
- `client/` draws the page.
- `garmin/` is the app for Garmin watches, a [project of its own](garmin/README.md).

Each feature has its own files, so that two people can work on different features without getting in each other's way. A new feature gets a new file in these folders, plus a line in the file that puts them together:

| Folder | Holds | Put together in |
| --- | --- | --- |
| `shared/protocol/` | The messages between browser and server | `shared/protocol.ts` |
| `server/messages/` | The checks on messages from a browser | `server/messages.ts` |
| `server/store/` | The tables in the database | `server/store.ts` |
| `server/races/` | Everything about a race except driving it | `server/races.ts` |
| `server/live/` | What each message does, and who gets to see it | `server/live.ts`, `server/live/messages.ts` |
| `client/home/`, `client/lobby/`, `client/race/` | The pages | `client/main.ts` |
| `client/styles/` | The styles | `client/style.css` |
| `docs/` | What players and hosts should know | this file |

On an invite-only server only the messages in `loginMessages` in `server/live/accounts.ts` work without a login. Everything else is refused before it reaches its feature.

A saved race is only a list of choices, so changed driving rules would change old races too. Raise `RULES_VERSION` in `shared/rules/version.ts` with such a change, and a test reminds you. Races and best runs from before are then no longer shown, and tournaments that are running cannot go on.

A new table goes into its feature's file in `server/store/`. A change to a table that players already use goes to the end of the list in `server/store/steps.ts`.

`npm run dev` starts a server that reloads on changes and needs `DATABASE_URL` too. `npm test` runs the tests with a PostgreSQL of their own, and `npm run typecheck` checks the types.

`npm run test:browser` clicks through login, a race and the editor in Chromium. Before the first time, run `npx playwright install chromium`.

GitHub runs all of this on every pull request and on `master`, and also starts the game in Docker. The steps are in `.github/workflows/checks.yml` and `browser.yml`. Only a new release changes the server, see [Releases](docs/releases.md).

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): you may use, change and share the game for any noncommercial purpose. Commercial use is not allowed. The license also applies to all earlier versions, from before it was added.
