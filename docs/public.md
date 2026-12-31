# Open to everybody

A server from `deploy/setup.sh` lets in only people with an invite. To open it, run this on the server as root:

```
/opt/race-n-chase/deploy/visitors.sh everyone
```

The first time it asks for your name, your address, your email and the company you rent the server from. These go into the imprint at `/imprint` and into the page about data protection at `/privacy`, which both have links at the bottom of the game. They are kept in `operator.env` on the server only.

Read both pages before you tell people about the game. They describe what the game stores, but they are a draft and no legal advice, and whether your server needs more depends on where you live and what you do with it.

`deploy/visitors.sh invited` closes the server again. Accounts and races stay, but everyone has to log in, and new accounts need an invite. `deploy/visitors.sh imprint` asks for the imprint again.

## What changes when it is open

| | Invite-only | Open |
| --- | --- | --- |
| Look around, race, join tournaments | with an account | everybody |
| Create an account | with an invite | everybody |
| Garage, upgrades, drawn tracks, hosting tournaments, writing in the chat | with an account | with an account |
| Drawn tracks | everyone on the server sees them | only the one who drew them and friends |
| Search engines | are asked to stay away | can list the start page |

[Accounts](accounts.md) has the limits that keep one visitor from filling the server, and [Reports](reports.md) what admins can do about bad messages and names. An open server needs an admin who looks at them now and then.
