# Your own server

Pick this if you have a computer that is always on and would rather not use GitHub. An install saves to **one** place:
GitHub or a server. The app looks and works the same with both.

    node server/server.js            # Node 18 or newer, nothing to install

It prints a setup link. Open it on each phone or browser once; it contains the key, so treat it like a password.

| Setting (environment) | Default | |
|---|---|---|
| `WORKOUT_DATA` | `~/workout-data` | where the data is kept. Never inside a public repo |
| `HOST`, `PORT` | `127.0.0.1`, `8080` | only this computer. Put a proxy with https in front for your phones |
| `WORKOUT_URL` | from HOST and PORT | the address phones use, for the setup link |
| `WORKOUT_KEY` | made on first start | kept in `.server/key` in the data folder |

**Phones need https**: the Android app and the "keep the screen on" and offline features don't work without it. Easy ways:
`tailscale serve 8080` (private, nothing open to the internet) or [Caddy](https://caddyserver.com) with your own domain.
With no terminal attached (systemd), add `--link` to have the setup link printed.

As a service (`/etc/systemd/system/workout.service`):

    [Service]
    User=you
    Environment=WORKOUT_URL=https://workout.example.com
    ExecStart=/usr/bin/node /home/you/workout-git/server/server.js
    Restart=on-failure
    [Install]
    WantedBy=multi-user.target

## The data

The folder has the same files as a GitHub data repo (format: [AGENTS.md](../AGENTS.md)), so an AI assistant on that computer
can read and edit them, also while the server runs. Phones pick changes up at their next sync. `live.md` is the running session.

- A change is kept on the phone until the server has it; a repeated one counts once.
- A file that is broken by hand stops saving with a clear message, instead of losing data.
- `.server/backups/` has how everything was before the first change of each day, for 30 days. This is on the same disk: back up
  the folder elsewhere too.
- If the server comes up with an empty or different folder (a disk that isn't mounted), phones stop and keep what they have.

## Moving between GitHub and a server

Sync, then *Saving, Change where it is saved*. An **empty** new place gets everything the phone has. A place that already has
data is never mixed with the phone's: the phone then shows what is there, and the old place keeps its copy.

## Planned: the server also syncs with GitHub

Not built. For someone who wants a server **and** a repo for an assistant like ChatGPT. Decided so far:

- The server does all of it, both ways, when it is given a token (`GITHUB_TOKEN`) and a repo. Phones only talk to the server
  and never fall back to GitHub: after a timeout nobody knows whether the server already saved the change.
- The server's data is the main copy. Edits in the repo are changes the server checks and takes over; refused ones are listed
  in a file in the repo.
- The data folder already has the repo's layout, and `docs/store.js` has the GitHub calls to reuse.

Rules so that nothing gets wiped:

1. **First sync:** repo empty: fill it. Server empty: take the repo's data. Both have data: go on only if they are the same,
   otherwise stop and ask which one wins. Never guess, never merge two unrelated logs.
2. Remember the last commit both sides agreed on. Every sync compares three versions: that one, the server's and the repo's.
   If that commit is gone (rewritten history), treat it as a first sync.
3. Only add commits on `main`, never force. (`live` is the one branch that is replaced.)
4. A data file that is missing or broken in the repo is a mistake to report, not "delete everything". The same for a commit
   that removes more than a handful of records at once: hold it and ask.
5. Back up before taking anything over.
