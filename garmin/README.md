# Race n Chase for Garmin watches

A Connect IQ app that takes part in the same races as the browser: against friends, AI cars or people who join from their phone. It needs the paired phone to be in reach, since the server knows the rules and the watch only shows what it says. How they talk is in [docs/garmin.md](../docs/garmin.md).

It is a project of its own, in Monkey C, and nothing in the game depends on it. It needs a server that has `/garmin`.

## On the watch

| Button | Touch | In a race | Elsewhere |
| --- | --- | --- | --- |
| Up, Down | Swipe up, down | Pick another point | |
| Start | Tap | Drive to the picked point. A tap picks a point, a second one drives there. | Open the menu |
| Menu, hold Up | Hold | Whole track, undo, give up | |
| Back | Swipe right | Back to all races | Close the app |

Green points are safe and a red cross is a crash. The watch buzzes when it is your turn.

To log in, choose "Log in" in the menu and type the code in the browser, in the account window under "Connect a Garmin watch". On an invite-only server the code comes up by itself.

## Build it

1. Install the [Connect IQ SDK Manager](https://developer.garmin.com/connect-iq/sdk/) and download the newest SDK and your watch in it. That needs a free Garmin account.
2. Make a key once: `openssl genrsa -out key.pem 4096 && openssl pkcs8 -topk8 -inform PEM -outform DER -in key.pem -out developer_key.der -nocrypt`. Keep it, and keep it out of Git. An update needs the same one.
3. In this folder, with the name of your watch from `manifest.xml`:
   ```
   monkeyc -d fr265 -f monkey.jungle -o RaceNChase.prg -y developer_key.der
   ```
4. Connect the watch by USB and copy `RaceNChase.prg` to its folder `GARMIN/APPS`.

The app plays on https://racenchase.de. For another server, change `resources/settings/properties.xml` before building. Once the app is in the Connect IQ Store, its address can also be changed in the Connect IQ app on the phone.

## Code

| File | Holds |
| --- | --- |
| `source/Link.mc` | The questions to the server and its answers |
| `source/GameView.mc`, `source/Board.mc`, `source/Track.mc` | What is on the screen |
| `source/GameInput.mc`, `source/Menus.mc` | Buttons, touches and menus |
| `tests/` | Runs the app in Node against a real server, with `npm test` in the folder above. No Garmin tools needed. |

The tests translate the Monkey C to JavaScript and put a simple watch around it. They find mistakes in what the app does, but only the real compiler and the simulator show whether it runs on every watch.
