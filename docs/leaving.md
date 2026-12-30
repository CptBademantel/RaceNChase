# Leaving a race

A player has left when none of their devices has the race open: they closed the page, went to another page of the game, or lost the connection. If a phone loses its network without a word, the server needs up to a minute to notice.

- They have 2 minutes to come back, and the others see the countdown. Without a time limit the race waits for them when they are up. Against the clock their time runs as usual.
- After that they are out, as if they had given up: "DNF". The car rolls on by itself, so nobody waits for it any more. In a rated race that is last place.
- When one car is left, it wins.
- When only AI cars are left, the race is cancelled, and the AI car in front wins. This also goes for "Give up".
- When everyone in a race between people has left, it rests and nobody is out. The 2 minutes start when the first one is back. This way a race can go on another day, and an outage of the server costs nobody the race.
- A car that has finished keeps its place.

Races of one car alone just wait. In a [tournament](tournaments.md) nobody has to stay on the race page. There, whoever runs out of time three turns in a row is out.

The time is in `shared/rules/leaving.ts`, the rules are in `server/races/leaving.ts`, and `server/live/leaving.ts` keeps the time.
