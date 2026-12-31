# Garage

Finished races unlock other cars, trails and upgrades for your account. You pick them under "Garage" on the main screen or with "Change car" in the lobby, and everyone in the race sees them. In most races they only change the look and all cars drive the same. The host can also let [cars drive differently](upgrades.md). The color is still chosen for each race, so that cars stay easy to tell apart. Guests drive the classic car and have no garage. AI cars drive it too, unless cars drive differently.

| Car | Unlocked by |
| --- | --- |
| Classic | everyone has it |
| Buggy | finishing a race |
| Police car | beating a hard or perfect AI |
| Muscle car | winning 3 races |
| Rally car | finishing on 5 different tracks |
| Pickup | finishing 20 races |
| Formula car | winning 15 races |
| Rocket | winning 10 races without a crash |
| Prototype | winning a tournament |

| Trail | Unlocked by |
| --- | --- |
| Line | everyone has it |
| Tire tracks | finishing 5 races |
| Ribbon | beating your own best run |
| Lightning | winning 3 races without a crash |
| Checkered | winning 10 races |
| Stars | finishing on 12 different tracks |

| Upgrade | Unlocked by |
| --- | --- |
| Big engine | winning 5 races |
| Sport brakes | winning 3 races without a crash |
| All-terrain tires | finishing on 8 different tracks |
| Roll cage | finishing 10 races |

- **What counts:** only races that your car drives to the finish, so a win because everyone else gave up does not. Driving alone counts as a finished race but not as a win. A race counts once, also after an undo, and what is unlocked stays unlocked.
- **From before:** races, wins and tournaments from before there was a garage count too, as far as the server still has them. Of a race that was followed by a rematch only the win is left.

To add a car or trail, add it to the list in `shared/garage.ts` and draw it in `client/cars.ts`. The server saves what an account has done, not what that unlocks, so a new one is there right away for everyone who has already reached its goal.
