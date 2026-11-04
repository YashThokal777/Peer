# Peer design system

Tokens live in `client/src/styles.css` (`:root`). If you change one place, change the other.

## Direction

Red pen on paper. Peer is a critique tool, so the interface stays quiet and
the user's document is the loudest thing on screen. Ink-coloured text on
neutral paper, with one vermillion accent.

## Color

| Token | Light | Use |
| --- | --- | --- |
| `--paper` / `--surface` / `--sunken` | #fbfbfa / #fff / #f3f3f1 | page, raised surfaces, hover and wells |
| `--ink` / `--ink-2` / `--ink-3` | #1b1b1a / #4a4a47 / #6b6b66 | text, secondary text, metadata (all ≥ 4.5:1) |
| `--rule` / `--rule-strong` | #e4e4e0 / #cfcfca | dividers, input borders |
| `--accent` | #c2371a | the primary action, the active thread tint, asset tags. Nothing else. |
| `--ok` / `--warn` / `--danger` | | resolved, reconnecting, errors |
| `--sheet` | #ffffff | the user's document. Stays paper white in both themes. |
| `--on-ink` / `--on-danger` | #ffffff | text on person inks and on error toasts |

Each person gets one of eight measured annotation inks from `INKS` in
`client/src/lib.js`: #9b3627, #275d9b, #208150, #9b5d27, #227d87, #9b276b,
#27369b, #477e20. They're used for pins, avatars and live cursors. White text
on each is at least 4.86:1. Add a new ink only after measuring it, because
fixed HSL lightness does not give equal contrast across hues. Dark mode
redefines every token except `--sheet` and the inks.

## Type

- Hanken Grotesk, one family. Hierarchy comes from size and weight.
- Scale: 13 for metadata, 14 for small text and controls, 16 for body, 17 for h3, 20 for h2, 28 for h1 (24 on phones).
- Nothing is smaller than 13px. Headings use `text-wrap: balance` and paragraphs use `pretty`. Prose is capped at 68ch.
- Heading levels never skip.

## Shape and space

- Radii: `--r-xs` 4px for inset pieces (segmented options, labels on pins, thumbnails), `--r-sm` 6px for inputs and buttons, `--r-md` 10px for surfaces and popovers. Document pages are square-cornered sheets. Only avatars and pins are round.
- Spacing scale: 4, 8, 12, 16, 24, 32, 48. Related items sit close and groups get the bigger gaps.
- Surfaces get a border **or** a shadow, never both. Only floating layers (popovers, toasts) cast a shadow.
- Lists (rooms, feed, threads) are divided rows, not grids of cards. Cards never nest.

## Motion

- 150–220ms, ease-out. No bounce or overshoot.
- Only real activity animates: new posts get a tint fade and dropped pins fade in. Status indicators stay still.
- The connection indicator only appears when something is wrong.
- `prefers-reduced-motion` turns all of it off.

## Review surface

- Pins and threads work by keyboard. Tab to a page and a crosshair appears. Arrow keys move it (Shift for bigger steps) and Enter opens the comment draft there. Each thread header is a button with `aria-expanded`.
- Every pin has a spoken name: number, author, page, resolved state and the opening words of the comment.
- On phones (600px and narrower) the comment draft is a bottom sheet, so it never runs off the screen. On wider screens it's a popover beside the pin that flips at the page's midpoint.
- PDF pages render as they near the viewport, at their displayed width × device pixel ratio (capped at 2400px).
- Live cursors live in their own store (`cursors.js`), so cursor movement only re-renders the cursor layers.

## News reader (`/news`)

- One story per card, like a deck. Up and down move between stories. Each card has three panels side by side: **Discussion**, **Story** and **Full story**. Swiping left opens Full story (Inshorts' convention) and swiping right opens Discussion.
- Every gesture also has a control and a key. The panel switcher and the up and down buttons sit above the card. J/K or the arrow keys move between stories, Left/Right switch panels, S saves and Esc goes back to the story. Wheel and trackpad flicks work too, and one flick moves one card even while momentum events keep arriving.
- Drags lock to one axis after 8px and commit at 18% of the card or on a fast flick. At either end they rubber-band. While dragging, the offset is written to CSS variables (`--drag-x`, `--drag-y`) so React doesn't re-render each frame. Story faces use `touch-action: none` and side panels use `pan-y`, so the side panels still scroll natively.
- Only the current card and its two neighbours are mounted. Off-screen panels are `inert`, and a polite live region announces the story and panel.
- New stories wait behind an "N new stories" pill instead of moving the card being read.
- Cover images come only from the ingest pipeline, never from users. Without a cover, the title gets the space.
- On touch devices the swipe hint disappears after the first swipe. Mouse and keyboard users keep seeing the shortcut line.

## Resume review tools

- Comment kinds are pill **chips** with a small colored dot: Typo (danger red), Impact (amber), Formatting (blue), Too long (gray), Strong point (green). The dot carries the color and the label stays in ink, so kinds can be told apart without relying on hue alone. A selected chip is solid ink.
- Chips are status and filters. Commands stay as buttons. Missing keywords use a dashed chip.
- Progress and score bars are 6px tall with a 3px radius. Progress is `--ok` and scores are `--ink-2`, so averages don't read as pass or fail.
- The Top reviewer **badge** is a small tinted rectangle (`--accent-tint` on `--accent`) and is never a chip, so it doesn't look clickable.
- An AI suggestion is labeled by an accent-outlined chip, and its text sits on a `--sunken` block. Never use an accent side stripe.
- The redactor draws solid `#111` boxes on the always-white `--sheet` in both themes, since that is what the posted file will contain.
- Compare view is two equal columns above 960px and stacks below that.
- The notifications popover is a 340px surface under the bell. On phones it becomes a full-width sheet below the top bar.

## Components

- **One primary button per view.** Everything else is a default or a `quiet` button.
- Every form field has a visible label. Inline reply boxes use `aria-label`, because the thread around them already gives the context.
- Click targets are at least 32px (44px for feed votes and full-width buttons). That includes text actions like Reply and Delete.
- Icons come from one stroke set (`Icon` in `components/ui.jsx`: 1.75px stroke, round caps), never unicode arrows.
- Browser defaults are themed: text selection uses the accent tint, the caret is the accent, and scrollbars use `--rule-strong`.
- Copy names the action: "Ask for feedback", "Post comment" and "Create room", not "Submit" or "Get started".

## Engagement surfaces

- **Level badges** reuse `.badge`. Helper is neutral (sunken), Expert uses the accent tint, Mentor is solid accent. Newbies show nothing, so threads stay quiet.
- **Outcomes** use the success green (`--ok`) as a soft pill: the one place green fills a shape, because it marks a real result.
- **Live events** get the accent border and a pulsing dot only while live. Upcoming ones are plain surfaces.
- **LinkedIn mark** is LinkedIn's own blue (#0a66c2), kept tiny; it's the only third-party color in the app.
- On phones, Sign out moves from the top bar to your profile page so the three nav links fit.
