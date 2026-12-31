# Garmin watch

Garmin watches can take part in the same races as browsers, against people and AI cars. The app for the watch is in [`garmin/`](../garmin/README.md), and the server side is described here.

- **Logging in:** the watch shows a code of six digits. Its owner types it in the browser, in the account window under "Connect a Garmin watch". A code works once and for 10 minutes. After that the watch has a login of its own, like any other device, and a new PIN ends it. On a server that is open to guests, a watch can also play without an account.
- **What works:** opening, creating and joining races, AI cars, moving, undo, giving up, rematches and invites. Tournaments, the garage, the chat and drawing tracks need a browser.
- **Coming and going:** a watch that has asked nothing for 40 seconds counts as gone, like a closed page. See [Leaving](leaving.md).

## How a watch talks to the server

A watch cannot keep a connection open, only ask through the phone it is paired with, so it sends `POST /garmin` again and again. The answer comes as soon as there is something new, or after 8 seconds. Outside of a simulator, watches insist on https with a certificate that phones trust.

| Field | Meaning |
| --- | --- |
| `device` | A secret of 32 hexadecimal digits that the watch made up for itself |
| `session` | The secret of its login, from an earlier answer |
| `seen` | The `seen` of the last answer. The next one waits until something has changed since. |
| `race` | The code of the race on the watch, to go back to it after the connection was lost |
| `key` | The `key` of the track that the watch has, so that a track is only sent once |
| `want` | `tracks` for the names of all tracks, `code` for a code to log in with |
| `send` | Up to four messages, in the words that browsers use. When one fails, the rest is dropped. |

On the server each watch has a stand-in for the connection of a browser, in `server/garmin/link.ts`, so all rules, limits and checks are the same. `server/garmin/view.ts` boils a race down to what a watch can draw: it knows no rules and only gets the points it can pick.
