# Guide for AI assistants

This is a workout tracker: a static web app in `docs/` and data as JSON files. The person you are
helping may not be technical. Do the git work for them, and explain in plain words.

## Where the data is

`docs/config.js` says which repo holds the data (`repo`, `branch`, `dir`). If `repo` is empty, it was
entered in the app: ask for it, it is usually `<owner>/workout-data`. If it is this repo, the data is
in `data/`. **Never put data or tokens in a public repo.**

## Reading

The app writes readable files into the data folder. Open only what the question needs: `feed.md` (last 7 days, what is
next) first, `INDEX.md` for which dates and exercises exist, `log/YYYY/YYYY-MM.md` for days, `progress/YYYY/<exercise>.md`
for one exercise, `plan.md`, `body.md`, `records.md`. They are rewritten on every save: never edit them, edit the JSON.

## While the person is training

The running session is in two files on the branch `live` of the data repo, rewritten a few seconds after every set. (With their
own server: the same two files in the data folder.)

- `live.md`: for reading. The current exercise, sets done, what is left, last time's numbers, and which of your changes were taken over.
- `live.json`: for changing. One row per set, plus a first row `"id":"session"` with the workout's `note`.

1. Read `live.md` again before every answer, and check its "as of" time: an old one can mean the phone has no connection.
2. To change something, get the newest `live.json`, edit only the rows it is about, keep every `id`, and commit to `live`. If GitHub
   says the file changed, read it again and redo the edit. Never force-push, merge or delete the branch.
3. In a row you can change:
   - `kg`, `reps`, `rir`, `seconds`, `km`, `hr_avg`, `hr_max`, `climb`: in a `done` row this corrects the set, in an `open` row it is the target
   - `status`: `open`, `done` (they did it and tell you) or `skipped`, with an optional `reason`. Skipping an exercise = all its rows
   - `exercise`: another machine, the same in all its rows. `note`: on the first row of the exercise
   - an extra set or exercise: a new row without `id`, with `exercise`, `status` and the numbers. Rows can't be removed: use `skipped`
4. The app reads it within about half a minute and shows what changed. **If both changed the same set, the app wins**; "Changes from
   live.json" in `live.md` then says what was not taken over, and why.
5. **Never add the running workout to the data files**: the app saves it there when it is finished. Then correct it there.

## Data files

One JSON file per kind, in the data folder. A file that does not exist counts as empty. Lists hold
one record per line; keep it that way so changes stay readable. Weights are kg, distances km, dates
`YYYY-MM-DD`.

**entries.json**: one exercise done on one day. Lists have one value per set.
```json
{"id":1,"day":"2026-01-05","session":"Full Body A","exercise":"Leg Press","reps":[12,12,10],"weights":[40,40,40],"rir":[3,2,2],"rest":[120,120,null],"note":"","created":"2026-01-05T18:30:00+10:00"}
{"id":2,"day":"2026-01-05","session":"Full Body A","exercise":"Treadmill Run","reps":[1500],"dist":[4],"hr_avg":[140],"hr_max":[160],"splits":[{"step":1,"spd":[9,9.5,10,10]}],"note":"","created":"2026-01-05T19:00:00+10:00"}
```
- `session` is the workout's name, exactly as in the plan. That is how a workout counts as done.
- `rir` = reps in reserve: how many more reps were possible. `rest` = seconds after each set.
- Timed exercises (planks) keep **seconds** in `reps`. Runs have `dist` (km) and seconds in `reps`.
- Each run is its own entry. Leave out lists that were not recorded. Dumbbell weights are per hand.
- Reuse an exercise's existing name; a new spelling starts a new history.
- Outdoor runs are their own exercise, `Outdoor Run`, never compared with `Treadmill Run` (records and pace trends are apart). Optional
  fields: `climb` (metres, one per run), `device` (text, what recorded it, e.g. `"Garmin"`; only a note, not for reports), and the time of
  each km as `"splits":[{"step":1,"sec":[360,365,355,80]}]`: one value per km, the last one for the part that is left.
- `instead_of` (optional): the exercise of the plan that this one replaced, for example because the machine was busy.

**sessions.json**: a finished workout: `{"id":1,"day":"…","name":"Full Body A","minutes":50,"note":"…"}`,
optionally `started` and `finished` (ISO times) and `times` (minutes per group and `break`). `minutes` is training time without long breaks.

**skips.json**: sets and exercises that were planned but not done: `{"id":1,"day":"2026-01-05","session":"Full Body A","exercise":"Plank","skipped":3,"planned":3,"reason":"sore"}`.
`reason` is optional, in the person's words. Read it before saying something was missed.
**alternates.json**: machines that can stand in: `{"exercise":"Leg Press","usual":"","alternates":["Hack Squat"]}`. `exercise` is the name in the
plan, `usual` what is done now if that is another one. The plan itself stays the same.

**plans.json**: see `docs/starter-plan.json` for the shape. Exactly one plan has `"active": true`.
- `schedule`: `rotation` (workouts follow each other, `rest_after` rest days) or `weekdays`
  (`weekday` 0 = Monday).
- `goal` (optional): how often a whole cycle should be done, `1/week` or `3/month`. It then sets the expected dates in place
  of `rest_after`. With `1/week`, `"fixed_days": true` also uses each workout's `weekday`. It is an aim, not a deadline.
- `weeks`: `calendar`, or `cycles` (a cycle ends when every non-optional workout is done once or skipped).
- Items: `sets`, `rep_lo`–`rep_hi`, `unit` (`reps`, `sec`, `min`, `km`), `rest` in seconds.
- `blocks`: stages by week or cycle: `from_week`, `to_week` (null = open), `max_sets`, `rir`, `notes`.
- To replace a plan part-way, add a new one with `first_week` set to the week or cycle it starts at,
  and set `active: false` and `ends` on the old one. That keeps the old one as a record.

**schedule.json**: what the owner decided about coming sessions, set in the calendar: `{"id":1,"cycle":3,"workout":"Full Body A","date":"2026-01-20"}`,
or `"skip": true` in place of `date`. `plan_id` is optional: without it, the active plan. All other sessions have only an expected date; `plan.md`
lists the next ones. Add, change or remove lines only when asked. The order of the workouts stays, a date must come after the
workout before it, and later ones shift by themselves. Removing the line takes it back.

**body.json**: one record per day: `day` and any of `weight`, `waist`, `body_fat`, `fat_mass`,
`lean_mass`, `muscle`, `visceral`, `sleep` (hours), `water` (litres), `note`.
**scans.json**: body scans: `day`, `time`, `source`, `metrics`, `note` (metric names: `SCAN_METRICS` in `docs/engine.js`).
**diary.json**: thoughts on a day: `day`, `time` (HH:MM, optional), `author` ("me" is the owner), `text`. Words with # are tags.
**app.json**: the phone app's own settings; leave it alone. Records with `app` and `ref` came from the phone: keep
both fields. You can correct such records like any other: the phone takes the change over, and if both changed the same value the phone wins.
**foods.json** / **food_log.json**: foods with nutrition per serving, and servings eaten per day
(`name` must match a food). **settings.json**: `{"protein_per_kg":1.6}`.

## Rules for editing data

1. Get the newest version first (`git pull`): the phone saves to the same files.
2. New records need an `id` that is not used in that file: highest existing id + 1.
3. Record what the person said. Don't guess missing numbers: leave them out, or ask.
4. Don't change the plan unless they ask for it. Suggest first.
5. Check before saving: `node scripts/check-data.js <data folder>`.
6. Commit with a short message such as `data: Leg Press 2026-01-05`. Never force-push.

The app picks up your commit the next time it opens or syncs.

## Making a workout plan

Ask about goals, experience, days per week, time per session, equipment, and injuries or health
conditions. Keep beginners at 2 to 3 full-body days. Point out that pain, pregnancy, recent birth or
a health condition is a reason to check with a doctor first.

## Changing the app

- Plain JavaScript, no build step. Run `npm test`, and look at the page in a phone-sized window.
- `docs/engine.js` has the rules and totals, also which session comes next and when (`coming`). It must stay free of network and page code.
  `docs/appdays.js` carries corrections made elsewhere into the phone's own copy of a gym day.
  `docs/store.js` saves to GitHub, `docs/readable.js` writes the readable files. `docs/phone.html` is the phone app (one
  page with its own style and code), `docs/phone-store.js` connects it to the data. The other files draw the full web page.
- `server/server.js` is the optional own server: the same rules and files without GitHub. `store.js` sends the same queue of
  changes to either. The plan for syncing a server with GitHub, and its safety rules, are in `server/README.md`.
- `android/` wraps `docs/` into an APK: timers, sounds and files in Kotlin, nothing about workouts. It is built by the
  workflow `android` (Actions, Run workflow) in any fork. App changes reach phones with the APK only after a new build.
- A new file that the page needs must also be added to `FILES` in `docs/sw.js`, or it won't work offline.
- If the repo has a `gh-pages` branch, the page is served from it: run `scripts/publish.sh` after pushing
  app changes. Otherwise a push to `main` publishes by itself. Data changes never need publishing.
- Put this copy's settings in `docs/config.js` so template updates merge cleanly.
- Updates: on GitHub use *Sync fork*, or `git remote add template https://github.com/awkto/workout-git`
  and `git pull --no-rebase template main`.
