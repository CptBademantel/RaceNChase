# Time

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
- A disconnected player's clock keeps running while somebody else in the race is there. It pauses when all players have left the race page or everyone who still drives has run out of time for three rounds in a row, except in a tournament. It also pauses with the time that is left when the server restarts. Whoever stays away is out after 2 minutes, see [Leaving](leaving.md).
- Moves cannot be taken back in a race against the clock.

While you wait for the others you can plan your next move, in every mode. It is made as soon as your turn comes. Pick it again to cancel. If another car is in the way by then, the plan is dropped and you choose as usual. This needs a device with one player on it.

The times are in `shared/rules/time.ts`.
