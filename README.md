# workout-git

A workout tracker for your phone with no server. The app is a web page on GitHub Pages, and your
data is plain JSON files in **your own private GitHub repo**. You use the page at the gym; your AI
assistant can read and edit the same files.

- Workout mode: your plan for the day, weight, reps and effort per set, rest timer
- Plans with rotating or weekday workouts, counted in weeks or cycles
- Runs, body weight, sleep, food and protein, body scans, graphs
- Works without reception: changes wait on the phone and are sent later
- "Copy for AI" copies the whole log as text for any chat assistant

Try it without an account: open the page and choose **Try it first**.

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
6. On the phone, use *Add to Home Screen* so it opens like an app.

With a paid GitHub plan, one private repo can hold both the app and the data, because Pages also
works from private repos there. Copy this repo into a private one, turn on Pages with *GitHub
Actions* as the source, and set `repo` in `docs/config.js` to that same repo. Only `docs/` is
published. If your account has no Actions minutes left for private repos, run
`scripts/publish.sh` after app changes and let Pages deploy from the `gh-pages` branch instead.

## Good to know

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
do not touch.

## Development

No build step and no dependencies. `npm test` runs the tests; `python3 -m http.server -d docs 8000`
serves the app. `docs/engine.js` holds the rules and totals, `docs/store.js` saves to GitHub.
Chart.js (MIT) is included in `docs/vendor`.
