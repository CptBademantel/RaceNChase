# Zones

A zone counts when a move ends in it, edge included. Driving through one has no effect. Where zones overlap, the one on top counts.

| Zone | The next move |
| --- | --- |
| Oil | Is the same as the last one. A car that stands still can set off as usual. |
| Gravel | Has to be at least one square slower, down to speed 1. |
| Turbo | Is pushed one square along the arrows, on top of the usual change by -1, 0 or +1. |

Oil and gravel only take choices away, so they never make a lap quicker. A slide into another car is a crash, just like being boxed in.

Each kind can be switched off when you create a race, and in the lobby. All built-in tracks have all three. The rules are in `shared/rules/steering.ts`, and the server, the browser and the AI all use them from there.
