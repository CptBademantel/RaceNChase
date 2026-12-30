# Sound

Every move has an engine that rises when the car speeds up and falls when it brakes. Crashes, zones, laps, the start and the finish have sounds of their own. A sound comes from the side of the board where the car is, and the cars of other players are quieter than yours.

Music plays in the background. In a race it has drums and a tune, and everywhere else only the calm parts.

Effects and music each have a switch and a volume under "Settings" in the header bar. They are saved with your account, and guests keep theirs in their browser. A device that is already open keeps its own volume when you change it on another one. Browsers stay silent until the first click or key, and the game is silent while its tab is in the background.

There are no sound files. The browser makes everything on the spot, from the code in `client/sound/`:

| File | Holds |
| --- | --- |
| `score.ts` | The notes of the music, written as text like `E5:6`, a note and its length in sixteenths |
| `music.ts` | The instruments |
| `cues.ts` | What there is to hear when a race changes |
| `effects.ts` | What each of those sounds like |

Both effects and music were made for this game, so the license of the game covers them too.
