# Changelog

Notable changes. Versions are git tags — `git tag` lists them, `git describe --tags` locates the current build between them.

## Unreleased

### Changed
- Redesigned around the pipeline. The header is now the line itself: Download → Seed → Clean → Move → Remove, with counts and sizes, and doubles as the list's navigation. Each stage states what it holds and offers its one action.
- One five-step track shows where a torrent stands, in the list and on its page. It replaces the progress gauge and the HR, ready and junk badges.
- The torrent page leads with the next step, and checks the disk for deselected files on its own.
- New look with light and dark themes that follow the system until you pick one. Works down to phone width.
- Media review says "Reject" where it said "Remove", which now only means removing a torrent from Transmission.
- The Junk and HR filters became the Clean and Seed stages. A location filter joins search and status.

### Added
- Clean up many torrents at once. The dialog rescans the disk and lists every file before anything is deleted.
- "Set folder…" for torrents whose files moved.
- Going back from a torrent keeps the stage, filters and scroll position. `/` focuses search.
- When Transmission drops out, the last known list stays visible, marked with its time.
- "Transmission is busy" is its own state, apart from "Can't reach Transmission", with a countdown to the next try. A change that times out says it may still go through later.

### Fixed
- Torrents whose files are missing no longer count as ready to archive; they have their own "Needs attention" stop.
- A tracker error no longer makes a seeding torrent look paused.
- The list keeps updating after the tab was in the background; polling used to stop until a reload.
- A busy Transmission is no longer flooded with retries: all tabs share one request, and the waits grow to a minute. Before, abandoned requests could fill its connection queue.
- Junk figures load after an outage too, so torrents with junk no longer show as ready to move.
- `bun run dev:mock` no longer writes to the live app's state in `.data`.

## [0.4.1] — 2026-10-21

### Fixed
- Shift+click range selection now works in the torrent list: the browser's native text-selection grab on shift+mousedown no longer swallows the click. Deliberate drag-to-select text still works.

## [0.4.0] — 2026-10-09

### Added
- Media review: swipe through every fully-downloaded video and image across all torrents — drag or ←/→ to keep or reject. Rejects are deselected in Transmission (joining the junk list) and cleared from disk in one confirmable action.
- Decisions manager (`/review/manage`): filter and search every media file by state — undecided, kept, removed, deleted — and change any decision: unkeep, restore, delete singles, or bulk-clear.

## [0.3.0] — 2026-10-05

### Added
- Junk indicators in the torrent list: a cached server-side sweep reports real reclaimable bytes per torrent as an amber badge, with a `Junk` filter chip to show only torrents worth cleaning.

## [0.2.0] — 2026-10-02

### Added
- Torrents can be grouped by file location in the list.
- In-browser playback: MP4/WebM stream directly, other formats are remuxed or transcoded on the fly by ffmpeg; images view inline; ↑/↓ switches between a torrent's playable files; playback resumes where it left off.
- Multiple download locations via `HOST_DOWNLOAD_ROOTS`, each enabled once from the UI.

### Fixed
- Remuxed fMP4 streams keep their init segment; 10-bit video falls back to transcoding.

## [0.1.0] — 2026-09-30

Initial release: SvelteKit / Svelte 5 frontend over the Transmission RPC API, Docker Compose on Bun.

- Live torrent list: filters, search, sorting, column picker.
- Finder-style multi-select, right-click context menu, bulk actions.
- Hit & Run group tracking seed-time obligations by size; archive-ready badge.
- Junk cleanup of unselected files (incl. `.part` leftovers), move to HDD, remove, add magnet.
- Terminal console design with light/dark theme.
