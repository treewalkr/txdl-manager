---
name: txdl
description: The Line — the download pipeline as the interface, on a cobalt band over a plain sheet
colors:
  band: "light oklch(0.41 0.175 264) / dark oklch(0.255 0.085 266)"
  sheet: "light #fff / dark oklch(0.185 0.014 266)"
  raise: "light oklch(0.968 0.006 264) / dark oklch(0.228 0.017 266)"
  ink: "light oklch(0.225 0.03 266) / dark oklch(0.945 0.008 264)"
  ink-2: "light oklch(0.475 0.028 266) / dark oklch(0.745 0.018 264)"
  blue: "light oklch(0.5 0.205 264) / dark oklch(0.7 0.145 262)"
  yellow: "light oklch(0.845 0.165 86) / dark oklch(0.84 0.155 87)"
  red: "light oklch(0.52 0.195 27) / dark oklch(0.735 0.155 25)"
typography:
  body: { fontFamily: "-apple-system, system-ui, sans-serif", fontSize: "13px", lineHeight: 1.45 }
  secondary: { fontSize: "12px" }
  heading: { fontSize: "17px", fontWeight: 600 }
  title: { fontSize: "21px", fontWeight: 600 }
rounded:
  control: "7px"
  menu: "10px"
  dialog: "14px"
spacing:
  gutter: "20px (16px under 720px)"
  row: "34px"
---

# Design system: txdl

Tokens live in `src/app.css`; page-specific styles live in their components.

## The idea

The pipeline is the interface. Download → Seed → Clean → Move → Remove is drawn as one line of five chevron segments and used at three sizes:

1. **Library** (`PipelineNav.svelte`): the header and the list's navigation.
2. **Row** (`Track.svelte`): where one torrent stands, in the Progress column.
3. **Torrent page** (`Track.svelte`, `large`): the same track with a note under each step.

`src/lib/pipeline.ts` is the only place that decides a stage. The three views draw its result and never work one out themselves.

## Colour is a signal

- **Blue:** Transmission is working on it, or has finished. Also selection, links and the confirming button in a dialog.
- **Yellow:** your move. Track segments, the stage's one action (`.btn.go`), the junk tag.
- **Red:** broken or destructive.
- **Grey-blue** (`--stalled`): should be running, but paused.

Yellow never decorates. If nothing waits for the user, nothing on screen is yellow. A torrent with missing files shows an empty track, because its progress can't be vouched for.

## Layout

- Every page is a cobalt **band** that says where things stand, over a scrolling **sheet** where the work happens. The active stage is a tab cut from the sheet, and it slides between stops.
- Full width. The Progress column takes the slack; the others keep their widths.
- The selection bar docks at the bottom in the band's colour and never covers rows.
- Under 720px a row becomes two lines: name and size, then track and status.

## Type

The system face, because the app sits beside Finder and Transmission. Tabular numerals everywhere. Monospace is for paths and variable names only. Sentence case; no uppercase labels.

## Components

- **Buttons:** `.btn`, plus `.primary` (blue), `.go` (yellow, at most one per view), `.destroy` (red, only as the final confirmation), `.danger` (red text, opens a confirmation), `.small`.
- **Icons:** `Icon.svelte`, one 16px stroke set. No Unicode glyphs as icons.
- **Dialogs:** native `<dialog>` through `Modal.svelte`. They name what they act on, and the button says what will happen ("Delete 5 files, free 744 KiB").
- **Toasts:** a popover, so they also show above an open dialog.

## Motion

120–240 ms, state changes only: the tab sliding, a dialog arriving, a review card leaving. The one loop is a faint highlight on Download and Seed while bytes are moving. `prefers-reduced-motion` turns everything off.

## Wording

Say what is true and what to do next: "Paused, still owes 17h", "3h 58m to go, done 7:15 PM". "Remove" always means from Transmission; "Clean up" means deselected files; "Reject" is a review decision.

## Keep

The Finder-style selection model (⌘/Shift-click, ⌘A, arrows, Space, Esc, right-click, double-click) is a product commitment. All text meets 4.5:1 in both themes.
