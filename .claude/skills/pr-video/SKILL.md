---
name: pr-video
description: Record a short annotated walkthrough video of a branch's user-visible change with the Playwright CLI, for attaching to its pull request. Use before opening a PR whose change shows in the UI, or when asked for a demo video of a change.
metadata:
  internal: true
---

# PR walkthrough video

A 30–90 second WebM: a chapter card per user-visible change, then the change
being used, with the cursor, click points and a highlight on what changed.
It ends up attached to the PR, and the repository is **public**: everything
on screen is published. Record only the demo seed's fictional company in a
throwaway database. This overrides `run-local`'s shortcut of reusing the
:8080 backend and its data for a UI-only change.

Work in `ui/tmp/pr-video/` (gitignored); `$OUT` below is its absolute path.
Run the CLI from `ui/` as `pnpm -s exec playwright-cli` (in zsh, wrap it in
a function, `P() { pnpm -s exec playwright-cli "$@"; }`, not a variable). Its
own guide is the `Agent skill:` path that `--help` prints; read its
`references/video-recording.md` for the `page.screencast` API.

## 1. Decide whether to record

Record when `git diff origin/main --stat` changes something a user sees:
templates, styles or behaviour under `ui/src/app`, or a server change that
shows on a page. Skip specs, refactors, tooling, dependencies and changes
with no page to show, and say in one line why there is no video.

## 2. Storyboard

Start from the user-visible `.changelog/` entries the branch adds
(`git diff origin/main --name-only -- .changelog`). Write
`$OUT/storyboard.md` with 3–6 **beats**: one per entry, or entries grouped
by page or feature when there are more than six. Each beat has:

- a chapter title of 2–5 words and the entry's sentence as its description;
- the page URL and the actions that show the change;
- the element to highlight with a caption: the thing that is new or different.

An entry the seed data cannot show (it needs a record shape the seed never
produces) is listed under "Not shown" with the reason, and named in the PR
body. Done when every user-visible entry is in a beat or under "Not shown".

## 3. Start a throwaway instance with demo data

Follow `run-local`'s worktree path: throwaway database, then the backend
and UI on it, as a second instance (backend :8081, UI
`outpost-ui-api-8081` on :4202) whenever :8080 is taken. Then seed it:

```sh
python3 demo/seed/seed.py --url http://localhost:<backend-port> --db-container outpost-<worktree-name>
```

`--db-container` is what keeps the seeder off the developer's database:
without it, it wipes the compose `db`. A full seed takes about a minute.
Done when each storyboard page shows seeded data.

## 4. Scout

`open` the UI port headless, `snapshot`, then sign in with
`fill <email-ref> admin@local`, `fill <password-ref> change-me`,
`press Enter`. Walk each beat with `goto`, `snapshot` and the actions, and
note a role-based locator for every element the script touches or
highlights (`generate-locator <ref>`). On a page with a chart, its
screen-reader table floods the snapshot: `find <text>` instead of reading
it all. Keep this browser open: the script runs in it, signed in.

Locators that differ from what a snapshot suggests:

- An input with a `list=` datalist is a `combobox`, not a `textbox`.
- To take focus off an input before a keyboard shortcut, run
  `page.evaluate(() => document.activeElement?.blur())`; clicking a heading
  can time out on a page whose `h1` is screen-reader-only.

## 5. Write and run the hero script

Once per machine, install Playwright's own ffmpeg, which the screencast
needs: `pnpm -s exec playwright-cli install-browser ffmpeg`.

Copy [template.js](template.js) to `$OUT/script.js` and fill in `OUT`, the
UI port, the first page and the beats. It already handles what a bare
script gets wrong: the viewport matches the video size, a leftover
screencast is stopped before `start`, `finally` stops it on error,
`highlight()` scrolls the target into view, places its caption inside the
frame and waits out its duration, and `pressKey()` shows a "press N" badge,
since a keypress alone leaves nothing on screen. Per beat: `chapter()`, the
actions (`pressSequentially` with a delay for typing), then `highlight()`.

Run it with `P run-code --filename $OUT/script.js`. Done when it runs to
the end without error.

## 6. Shrink and check the recording

The raw recording runs at about 15 MB a minute. Re-encode it:

```sh
ffmpeg -y -v error -i $OUT/demo-raw.webm -c:v libvpx-vp9 -b:v 0 -crf 40 -row-mt 1 -deadline good -cpu-used 4 -an $OUT/demo.webm
ffprobe -v error -show_entries format=duration,size -of default=nw=1 $OUT/demo.webm
rm -rf $OUT/frames && mkdir $OUT/frames
ffmpeg -v error -i $OUT/demo.webm -vf fps=1 $OUT/frames/%03d.png
ffmpeg -y -v error -pattern_type glob -i "$OUT/frames/*.png" -vf "scale=320:-1,tile=8x12" -frames:v 1 $OUT/contact.png
```

Read the contact sheet, then any frame it leaves unclear. The video is done
when it is under 10 MB and 90 s, every beat's chapter card and highlight
appear legibly, no caption covers what it points at, and no frame shows an
error, a running spinner, an empty list or a sign-in page. Otherwise fix
the script and record again.

## 7. Hand off

`P close`, and stop the throwaway instance (`run-local` step 6). Report `$OUT/demo.webm` and any
"Not shown" entries. The PR step attaches the video, which uploads it
without committing it; see `references/pr-attachments.md` in the CLI's
guide for `gh pr create --attach` and `gh pr comment --attach`.
