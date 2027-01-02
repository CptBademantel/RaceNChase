# After a race

A moment after the finish a window shows the result and the ways to go on. "Look at the board" closes it. The same buttons are then next to the board, and on a phone "Continue" opens the window again.

- **Rematch**, or "Race again" for one car alone: the same race starts again right away. Only the host can do this. The cars of deleted accounts stay out of it.
- **Lobby**: back to the lobby of the race, with the same code, chat, colors, AI cars and wins. Others can join there, and the host can change the AI cars and the [settings](lobby.md) before the next start. Every player can do this.
- **Tournament**: back to the tournament that the race belongs to.
- **Main screen**: back to the start page.

When one player goes to the lobby, the others keep the result on their screen until they choose something themselves. Players who no longer have the race open when the lobby comes back lose their place in it, but can join again. If the host has left, the next player is the host.

The window is in `client/race/result.ts`, and the way back to the lobby is in `server/races/again.ts`.
