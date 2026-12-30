# RaceNChase

A turn-based racing game on graph paper, played in the browser and hosted on your own network. Your car keeps its speed, and each turn you can change it by at most one square in each direction.

## Run it

Get the code, then run the setup script in its folder:

| System | Command |
| --- | --- |
| Arch Linux, macOS | `./setup.sh` |
| Windows | Double-click `setup.bat` |

It installs Docker if that is missing, starts the game and prints the addresses to open. On macOS it needs [Homebrew](https://brew.sh) to install Docker. On Windows it may ask you to restart once and run it again. Run the script again after pulling a new version.

If Docker is already running, `docker compose up -d --build` does the same. Races are kept in the `race-n-chase-data` volume, so they survive updates. The game uses port 3000. To change that, put `PORT=8080` in a file named `.env` in this folder.

Without Docker you need [Node.js](https://nodejs.org) 22.18 or newer:

```
npm ci
npm run build
npm start
```

These settings are for running it without Docker:

| Setting | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port for the page and the live connection |
| `HOST` | `0.0.0.0` | Address to listen on. Use `127.0.0.1` to allow only this machine. |
| `DATA_DIR` | `data` | Folder for the SQLite database with all races |

There are no accounts: anyone who can reach the server can create and join races, and watch those that allow it. Keep it inside your network. Behind a reverse proxy, let the proxy pass WebSocket connections for `/ws`.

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

## Watching

Races that somebody is playing right now are listed on the start page under "Watch live". Opening the link or code of a running race works too. The host can choose "Only the players" in the lobby, which hides the race from everyone else once it starts.

Players see how many are watching. Spectators never see planned moves, and they have no effect on turns, clocks or the pause when all players have left.

## Colors and scores

Everyone picks a color for their cars in the lobby. The bar above the board lists the cars in running order, with lap, speed, turns, how much of the race is done, and wins. Wins add up over rematches, and a draw counts for everyone in it.

## Tracks

Twelve tracks come with the game. Big Oval, First Loop and Twin Hairpins are made up. Martinsville and Daytona Oval are NASCAR ovals, and Monaco, Monza, Silverstone, Bathurst, Le Mans, Spa-Francorchamps and the Nürburgring Nordschleife are road circuits. They follow the shape of the real ones loosely, not to scale. A lap of the Nordschleife takes about 90 turns, three times as many as Big Oval.

"Draw your own track" on the start page opens the editor. Click the paper to place the corners of the outer wall, then the inner wall, then the start line. After that you can add oil, gravel and turbo zones, which may reach over the walls. Click a zone to change it, remove it or turn its arrows. Saved tracks are on the server, so everyone can race on them, but only the browser that drew a track can change or delete it. "Save as file" and "Open file" move tracks between servers.

The paper can be up to 120 by 80 squares. The editor refuses walls that cross, a start line with room for fewer than two cars, tracks no car can get around, and zones that could trap a car.

## Themes

Each browser picks its own theme under "Settings" in the header bar, where every theme shows a small preview. There are twelve, each with its own moving background. The backgrounds stand still when the system asks for reduced motion.

To add a theme, copy a block in `client/themes.css` and give it a new name, add a scene with that name to `client/scenes.css`, and add the name to the list in `client/theme.ts`. The pictures in the scenes are in `client/scenes/`. The tests check that the colors are readable and that scenes only move in ways that are cheap to draw. Other settings go into the list in `client/header.ts`.

## Code

- `shared/` holds the rules, the tracks and the message types. Server and browser run the same rules.
- `server/` checks every move, stores races and keeps all devices in step.
- `client/` draws the page.

`npm run dev` starts a server that reloads on changes, `npm test` runs the tests, and `npm run typecheck` checks the types.

GitHub runs all of this on every pull request and on `master`, and also starts the game in Docker. The steps are in `.github/workflows/checks.yml`.
