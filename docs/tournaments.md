# Tournaments

"New tournament" on the start page sets one up, for 2 to 16 players. Others join with the link or the code, or by invite from a friend, and the host can add AI cars.

- **Championship:** one round per track, and everyone races in every round. Only on a drawn track with room for two cars, an odd number of players leaves one over. That one gets a free pass with 5 points, and nobody gets a second one before everyone had one. A race gives 5, 3, 2 and 1 points by place. With more than four players a round is split into several races, drawn so that everyone meets as many others as possible. The most points win, then the most races won. Players who are still level share the place.
- **Knockout:** duels, and the winner goes on. The draw is random, and players without an opponent get a free pass in the first round. After a draw the car that started second goes on.
- Every player needs their own device, because the races of a round run at the same time.
- The host picks which [zones](zones.md) are on the tracks. They are the same in every race.
- There is always a time limit. The clocks run while any player of the tournament is there, and rest when all have gone, so it can go on another day.
- The host starts each round. While the host is away, any other player can.
- A race starts when all its players are there, or after 3 minutes without the missing ones. Whoever runs out of time three turns in a row is out of that race, and the car rolls on by itself. When one car is left, it wins.
- Whoever leaves keeps their points but does not race again. The host can remove players, but not in the middle of a rated race, since that would decide it. They can be removed when it is over.
- A tournament without a name of its own is called after its host. When that account is deleted, it becomes "Deleted player's cup".
- Races between accounts can be rated. A race that somebody missed from the start does not count, but giving up in the middle of one does.

The rules are in `shared/rules/tournament.ts`, and `server/tournaments.ts` runs them.
