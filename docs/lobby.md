# Lobby

Until the race starts, the host can change all of its settings with "Change settings": track, laps, zones, time limit, rated or not, and whether cars drive differently. Every change counts right away, and everyone in the lobby sees it. The players, their colors and their wins stay.

- **Tracks** with fewer starting points than there are cars in the lobby cannot be picked.
- **Rated** goes off when the race loses its time limit or cars start to drive differently. Tick it again after changing back.
- **Cars:** when cars start to drive differently, AI cars get a random car with upgrades. A car that somebody put together for a race with all cars is gone once the host changes to another kind.

The host can also add and remove AI cars, and choose who can [watch](watching.md). Everybody picks their own color.

The window is in `client/lobby/setup.ts`, and the server makes the changes in `server/races/setup.ts`.
