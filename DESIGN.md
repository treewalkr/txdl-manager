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
  small: "6px"
  control: "8px"
  large: "12px"
spacing:
  gutter: "20px (16px under 720px)"
  row: "34px"
---

# Design system: txdl

Tokens live in `src/app.css`; page-specific styles live in their components.

## The idea

The pipeline is the interface. Download → Seed → Clean → Move → Remove is one line of five chevron segments, used at three sizes: the header (`PipelineNav.svelte`), a table row and the torrent page (both `Track.svelte`).

`src/lib/pipeline.ts` alone decides which stage a torrent is in.

## Colour

- **Blue:** Transmission is working on it, or done. Also selection, links and confirm buttons.
- **Yellow:** your move. If nothing waits for the user, nothing is yellow.
- **Red:** broken or destructive.
- **Grey-blue:** paused when it should run.

Colours, corners (`--r-s`, `--r`, `--r-l`) and the one shadow are tokens in `src/app.css`. Don't add one-off values.

A torrent with missing files shows an empty track: its progress can't be vouched for.

## Layout

- A cobalt band says where things stand; the sheet below it scrolls. The active stage is a tab cut from the sheet.
- Full width. The Progress column takes the slack.
- Under 720px a row becomes two lines.

## Type

The system face, tabular numerals, sentence case. Monospace only for paths and variable names.

## Components

- **Buttons:** `.primary` (blue), `.go` (yellow, one per view), `.destroy` (red, final confirmation only), `.danger` (red text, opens a confirmation).
- **Icons:** `Icon.svelte`. No Unicode glyphs.
- **Menus and dialogs:** `Menu.svelte`, `Modal.svelte`. A dialog names what it acts on.

## Motion

State changes only, 120–240 ms. Nothing loops.

## Words

- Say each thing once. If the header shows a count, the page doesn't repeat it.
- Leave a value blank rather than print a dash or a zero.
- Explain only what the screen can't show.
- "Remove" means from Transmission, "Clean up" means unchecked files, "Reject" is a review decision.

## Keep

The Finder-style selection (⌘/Shift-click, ⌘A, arrows, Space, Esc, right-click, double-click) is a product commitment. Text meets 4.5:1 in both themes.
