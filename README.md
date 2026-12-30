# RaceNChase

A turn-based racing game on graph paper, played in the browser and hosted on your own network. Your car keeps its speed, and each turn you can change it by at most one square in each direction.

## Run it

With Docker:

```
docker compose up -d --build
```

Then open `http://<address of the machine>:3000`. Races are kept in the `race-n-chase-data` volume, so they survive updates. To use another port, set `PORT`, for example `PORT=8080 docker compose up -d`.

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

There are no accounts: anyone who can reach the server can create, join and watch races. Keep it inside your network. Behind a reverse proxy, let the proxy pass WebSocket connections for `/ws`.

## Rules

- Each turn a car repeats its last move, changed by -1, 0 or +1 across and down.
- A move that crosses a wall is a crash. Touching a wall is fine. The car goes back to where it was, stops, and misses half its crash speed in turns, rounded up.
- A car cannot land on or pass exactly through a point that another car is on.
- Crossing the line backwards takes a lap away.
- When a car finishes, the round is played out. The car farthest past the line wins.

## Code

- `shared/` holds the rules, the tracks and the message types. Server and browser run the same rules.
- `server/` checks every move, stores races and keeps all devices in step.
- `client/` draws the page.

`npm run dev` starts a server that reloads on changes, `npm test` runs the tests, and `npm run typecheck` checks the types.
