# Rules

Players find these under "Rules" in the header bar. That text is in `client/rules.ts`.

- Each turn a car repeats its last move, changed by -1, 0 or +1 across and down.
- A move that crosses a wall is a crash. Touching a wall is fine. The car goes back to where it was, stops, and misses half its crash speed in turns, rounded up.
- Oil, gravel and turbo zones change the next move of a car whose move ended in them. See [Zones](zones.md).
- A car cannot land on or pass exactly through a point that another car is on.
- In some races [cars drive differently](upgrades.md). Then some of the rules above are changed by the car and its upgrades.
- AI opponents play by the same rules. Each gets a random name from `server/races/ai-names.ts`, with its level next to it. Easy and medium keep to a top speed of 3 and 4, and both keep ways out open where other cars could trap them. Hard takes the quickest route it can find. Perfect knows the fewest turns to the finish from every point at every speed, and looks several moves ahead to block other cars and avoid being blocked.
- Crossing the line backwards takes a lap away.
- When a car finishes, the round is played out. The car farthest past the line wins.
- Whoever gives up is out, and the car rolls on by itself. The race goes on for the others and ends when one is left, who wins. When only AI cars are left, it is cancelled and counts as lost. The same happens to players who [leave](leaving.md). In a rated race giving up counts as last place.
