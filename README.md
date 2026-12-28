# workout-git

A workout tracker for your phone with no server. The app is a web page on GitHub Pages, and your
data is plain JSON files in **your own private GitHub repo**. You use the page at the gym; your AI
assistant can read and edit the same files.

- Workout mode: your plan for the day, weight, reps and effort per set, rest timer
- Plans with rotating or weekday workouts, counted in weeks or cycles
- A calendar of what you did and what comes next: move a session by dragging it, or skip it. Set a goal such as one round of
  all workouts a week, and later sessions shift along when you are late
- Runs, body weight, sleep, food and protein, body scans, graphs
- Works without reception: changes wait on the phone and are sent later
- "Copy for AI" copies the whole log as text for any chat assistant

There are two pages on the same data:

- **`phone.html`: the app for the gym.** Rest timer that can start your next set, clocks for weights, core and running,
  supersets, notes, a diary, undo. Also as an **Android app (APK)**, which keeps timers going and dings with the screen locked.
- **The front page: everything else**: plan editor, food, body, scans, graphs and the full table.

Try it without an account: open either page and choose **Try it first**.

## Make your own (about 10 minutes)

An AI coding assistant can do steps 1 to 3 for you: point it at this repo and
[AGENTS.md](AGENTS.md).

1. **Fork this repo.** Forks of a public repo are public. That is fine: your data does not go in here.
2. **Turn on the page:** in your fork, Settings → Pages → *Deploy from a branch*, branch `main`,
   folder `/docs`. After a minute it is at `https://<you>.github.io/workout-git/`.
3. **Make a private repo for your data**, for example `workout-data`. It can be empty.
4. **Make a token:** [new fine-grained token](https://github.com/settings/personal-access-tokens/new).
   Choose *Only select repositories* and pick the data repo. Under Permissions, set *Contents* to
   *Read and write*.
5. **Open your page**, enter the data repo and the token, and press Connect. It adds a starter plan
   that you can edit in the Plan tab or have your assistant replace.
6. **On the phone:**
   - **iPhone:** open `https://<you>.github.io/workout-git/phone.html` in Safari, tap Share, *Add to Home Screen*, and open it
     from there. Paste the setup link (on a connected device: Settings, Saving, *Copy setup link*) or the repo and token.
     Do this inside the home screen app: it has its own storage. A web page can't ding with the screen locked, so the app
     keeps the screen on during a session. If it does get locked, the timers catch up when you open it again.
   - **Android:** the same page works, or install the APK, see below.

With a paid GitHub plan, one private repo can hold both the app and the data, because Pages also
works from private repos there. Copy this repo into a private one, turn on Pages with *GitHub
Actions* as the source, and set `repo` in `docs/config.js` to that same repo. Only `docs/` is
published. If your account has no Actions minutes left for private repos, run
`scripts/publish.sh` after app changes and let Pages deploy from the `gh-pages` branch instead.

## Your own server instead of GitHub

If you have a computer that is always on: `node server/server.js` keeps the data there, no GitHub account or token needed.
Pick one of the two; the app is the same. See [server/README.md](server/README.md).

## The Android app

Your fork builds its own APK on GitHub, with your changes in it. Nothing to install on your computer:

1. In your fork open **Actions** and allow workflows (GitHub turns them off in new forks).
2. Choose **android**, **Run workflow**. After about 5 minutes the APK is under **Releases**. Open that page on the phone and tap it.
3. **Do this once before you rely on it:** run `scripts/make-android-key.sh` (needs Java and the `gh` tool). It makes your own
   signing key and stores it as secrets of your fork. Without it every build has a different test key, and Android then only
   installs a new version after you remove the old one.

The app gets an id from your GitHub name and repo, so several people's versions can sit side by side. Its name is
*Workout*, or whatever you set in the Actions variable `APP_LABEL`. The APK contains `docs/`, the same files as the website,
so there is one app to change. To build on your own computer: `cd android && ./gradlew assembleRelease` (Android SDK, Java 17).

## For your AI assistant

Besides the JSON files, the app writes readable ones next to them: `feed.md` (last 7 days and what is next), `INDEX.md`,
`log/` by month, `progress/` by exercise, `plan.md`, `body.md`, `records.md`.

While a session runs, the branch `live` shows it set by set, and an assistant can change it too: correct a set, set the next
weight, skip something. The app merges both; if both changed the same set, the app wins. Everything also works without a
connection: the phone keeps what you log and merges when it is back (turn off with `live: false` in `docs/config.js`).

## Good to know

- The exercise pictures (`docs/pics/`) were made with an image generator for this app. They show the idea, not perfect form.
- **The token is the key to your data.** It is stored in the browser on that phone and only sent to
  GitHub. Anyone who has it can read and change that one repo. If a phone is lost, delete the token
  on GitHub.
- Pages under the same `<you>.github.io` address share browser storage, so don't host pages there
  that you don't trust.
- The page itself is public, but shows nothing without a token. The app refuses to save to a public repo.
- Tokens expire. The app then says "Not saved" and keeps your changes until you paste a new one.
- Everything ever saved is in the data repo's git history, so mistakes can be undone.

## Updates

Use **Sync fork** on GitHub to get new versions. Your settings are in `docs/config.js`, which updates
do not touch. Changed the app yourself? Git merges template updates with your changes and asks where both touched the same line.

## Development

No build step and no dependencies. `npm test` runs the tests; `python3 -m http.server -d docs 8000`
serves the app. `docs/engine.js` holds the rules and totals, `docs/store.js` saves to GitHub.
`docs/phone.html` is the phone app; `docs/phone-store.js` connects it to the data and turns the app's calls into changes for it.
Chart.js (MIT) is included in `docs/vendor`.
