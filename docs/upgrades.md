# Cars and upgrades

When you create a race, you choose under "Cars and upgrades" how cars drive. Only the first choice is there for guests:

| Choice | What it means |
| --- | --- |
| All the same | Every car drives by the plain [rules](rules.md), and is only a look. |
| Own cars | Everyone drives the car and upgrades from their [garage](garage.md). Guests drive the Classic. |
| All cars | Everyone with an account can take any car and upgrades for this race, with "Set up car" in the lobby. Guests drive the Classic. |

Only races in which all cars drive the same can be rated, and tournaments are always driven that way. AI cars get a random car with two upgrades.

| Car | Strength | Weakness |
| --- | --- | --- |
| Rally car | Steers freely on oil and gravel | Top speed 7 |
| Pickup | Misses only a third of its speed in turns after a crash | Top speed 7 |
| Muscle car | Turbos push it two squares from speed 3 | No change across and down at once from speed 7 |
| Formula car | Can brake by two from speed 7 | No change across and down at once from speed 6, and misses its full speed in turns after a crash |

All other cars drive like the Classic.

A car carries up to two upgrades. Once unlocked they stay, and you can swap them before every race.

| Upgrade | Strength | Weakness |
| --- | --- | --- |
| Big engine | Turbos push two squares from speed 3 | One more missed turn after a crash |
| Sport brakes | Can brake by two from speed 7, or from 6 on the Formula car | No change across and down at once from speed 7 |
| All-terrain tires | Steers freely on oil and gravel | Top speed one lower, and never above 7 |
| Roll cage | Half the speed in missed turns becomes a third, and the full speed becomes half | Top speed one lower, and never above 8 |

- **Upgrades that do nothing** for a car, such as the tires on the Rally car, cannot be put in.
- **Top speed:** a turbo can push a car beyond it. Then it has to slow down as much as it can until it is back.
- **Braking by two** works across or down, not both. The points for it are on the board, and the key 0 picks the one in the direction in which the car is faster.
- **When it counts:** the car you start with is the one you finish with. Changing your garage in the middle of a race does nothing until the next one.

## Changing the numbers

They are in `shared/upgrades.ts`, and what they can be made of is in `shared/rules/traits.ts`. A race and a best run keep a copy of the numbers they were driven with, so changing one here does not change any old race. Changing what a trait does in `shared/rules/` does, and needs a new `RULES_VERSION`.

The numbers were chosen with a search for the quickest lap on 14 built-in tracks. For a perfect driver all 41 combinations take between 0.8% fewer and 1.7% more turns than the Classic on average, and none is the quickest on more than 7 of the tracks. One percent is about half a turn a lap. A driver who makes one random move in ten is quickest with a Roll cage and slowest in a Formula car with a Big engine. Blocking and longer races were not measured.
