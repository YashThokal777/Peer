# Peer

Community rooms for developers and founders, plus a Figma-style feedback tool:
upload a resume or pitch deck, and reviewers drop pins anywhere on it and
discuss each spot in a thread, live.

## Run it locally

Needs Node 20+. No database setup: without `DATABASE_URL` the server uses an
embedded Postgres (PGlite) stored in `server/data/`.

```bash
npm run install:all
npm run dev            # API on :4000, web on http://localhost:5173
```

Two demo accounts are seeded in development (see `server/src/seed.js`). Sign in
as one in a normal window and the other in a private window to try live
collaboration: presence, cursors, pins, replies and votes sync instantly.

The server fills the AI / Tech News room by itself: it ingests news 3 seconds after it starts and again every 30 minutes. To run an ingest right now:

```bash
npm --prefix server run ingest:news
```

## Architecture

```
React (Vite)  ── REST (JWT) ──▶  Express  ──▶  Postgres / PGlite
     ▲                              │
     └──── Socket.io (broadcasts) ◀─┘
n8n ── POST /api/posts (x-api-key) ──▶ Express
```

- **REST is the source of truth for writes.** Every mutation is validated and runs
  in a transaction; Socket.io only broadcasts the committed result, plus
  ephemeral signals (presence, cursors, typing) that are never stored.
- **Pins use normalised coordinates** (`x`, `y` in 0..1 of the rendered page, plus
  `page` for multi-page PDFs), so they land on the same spot at any screen size.
  PDFs are rendered client-side with pdf.js.

## Reliability decisions

| Problem | Approach |
| --- | --- |
| Double clicks or retries double-count votes | Votes are "set state" (`PUT {voted: true}`), not toggles. A `(target, user)` primary key plus a conditional counter update in one transaction make concurrent votes race-free without Redis. |
| REST response and socket echo arrive in either order | All client state is keyed by id. Optimistic items carry a `client_nonce` that the server echoes back, so the temporary copy is swapped for the real one exactly once. |
| A send fails | Optimistic comments show "not sent" with Retry and Discard. A failed pin returns its text to the draft, so nothing typed is lost. |
| The network drops | Socket.io connection-state recovery replays missed events after short gaps. Otherwise the client rejoins and refetches. The header shows Live or Reconnecting. |
| n8n reruns or retries | `UNIQUE (room_id, source_url)` makes ingestion idempotent. Duplicates return `200 {duplicate: true}`. |
| Feed pages shift as new posts arrive | Keyset pagination on `(created_at, id)`, with the cursor holding Postgres' full-precision timestamp. |
| Fake uploads | The server checks MIME type and magic bytes, has a 10 MB limit, and uses random filenames. |
| Pin + first comment half-written | Created in one transaction, so no orphaned pins. |
| Two dev servers on one embedded DB | A PID lock file refuses the second process, because sharing the directory corrupts PGlite. |

## n8n

Import `n8n/peer-news-workflow.json`. Set the env vars `PEER_URL` and
`PEER_INGEST_API_KEY` (matching the server's `INGEST_API_KEY`). It runs every
2 hours: Hacker News, then Inshorts-style summaries, then `POST /api/posts`.
HTTP nodes retry 3 times.

## Deploy

- **Backend** (Render or Railway): set `DATABASE_URL` (managed Postgres),
  `DATABASE_SSL=true`, `JWT_SECRET`, `INGEST_API_KEY`, `CLIENT_ORIGIN`. Use
  real Postgres in production, because PGlite is single-process.
- **Uploads** go to local disk (`UPLOAD_DIR`). On hosts with ephemeral disks,
  mount a persistent volume or move to S3/R2 (the only change is in `routes/posts.js`).
- **Frontend**: `npm run build`. Either the Express server serves `client/dist`
  (one service), or deploy `client/` to Vercel with rewrites for `/api`,
  `/uploads` and `/socket.io` to the backend.

## Scope status

- Done: auth, rooms (create, join, leave, members), live feed with infinite
  scroll, discussion threads, resume + pitch-deck (PDF) feedback with pins,
  threaded replies, upvotes, resolve or reopen, presence, live cursors, typing
  indicators, news ingest script and n8n workflow.
- Not built: landing-page screenshots (Puppeteer) and LinkedIn asset type,
  per the "add last, drop first" plan.

## Resume reviews

Feedback posts in a roast room get a set of review tools on top of pinned comments:

- **Comment kinds.** Tag a pin as Typo, Impact, Formatting, Too long or Strong point. The panel filters by kind and shows counts. The pin's creator can change the kind later.
- **Versions.** The author uploads a new version from the post page. It carries over the role, job post and roast level, links back to earlier versions (v1, v2 …) and lists the comments still open on the previous version, each with **Mark fixed**. **Compare with v1** shows both versions side by side.
- **Progress.** "3 of 5 fixed" sits under the title. **Ask for another look** notifies everyone who reviewed any version (at most once every 10 minutes).
- **Notifications.** The bell in the top bar shows new comments on your posts, your comments being marked fixed, new versions and "another look" requests, live over the socket.
- **Scorecard.** Reviewers score Clarity, Impact, Format and Relevance from 1 to 5. Everyone sees the averages. Authors can't score their own post.
- **Target role and job post.** Add them when posting or later with **Edit**. **Check keywords** lists terms from the job post that don't appear in the resume. It reads text from the PDF in the browser, so it doesn't work on images or redacted PDFs.
- **Roast level.** Gentle, Honest or Brutal tells reviewers how direct to be.
- **Hide personal details.** Before posting, Peer marks the name, email, phone and profile links. You can drag to hide more or click a box to keep it. PDFs are rebuilt from page images, so the hidden text is gone from the file and not just covered.
- **Karma.** See [Keeping reviewers coming back](#keeping-reviewers-coming-back).
- **Download feedback.** Builds a PDF of the document with the numbered pins drawn on it, followed by every thread and the scorecard.
- **Suggest a rewrite (AI).** On an open thread, Peer sends a crop of the page around the pin and the comment to Claude, then posts a rewrite as an "AI suggestion" reply that people can upvote or copy. It never makes up numbers and uses placeholders like `[X%]` instead.

### Turning on AI rewrites

Set `ANTHROPIC_API_KEY` in the server's environment and restart it. Without a key the button explains that AI suggestions aren't set up. Requests use `claude-opus-5-5` with low effort and are limited to 6 per minute per user. Server-side fallbacks are on (`server-side-fallback-2026-07-01`, `fallbacks: 'default'`), so if the primary model declines a request, the API retries it on a suitable fallback model. If every model in the chain declines, the button says it couldn't suggest a rewrite. Remove those two fields in `server/src/ai.js` to turn this off.

## News reader

Open **News** in the top bar, or go to `/news`, to read the AI & tech room one card at a time: swipe up for the next story, left for the full story, right for the discussion. On desktop, J/K and the arrow keys do the same.

### Sources

The server pulls from about 40 sources (listed in `server/src/news/sources.js`): RSS and Atom feeds from TechCrunch, The Verge, Ars Technica, Wired, MIT Technology Review, OpenAI, Google AI, Hugging Face, BleepingComputer, Krebs, 9to5Mac, Space.com, Polygon, CoinDesk and more, plus Hacker News. For Hacker News it takes the front page and searches for AI, LLM, OpenAI, Anthropic, startups, security, Apple, Rust and SpaceX stories with more than 40 points from the past week.

- Each source contributes up to 12 of its newest stories per run, and only stories from the last 10 days are taken (`NEWS_PER_SOURCE`, `NEWS_MAX_AGE_DAYS`).
- The same story from two feeds is posted once, because URLs are compared after tracking parameters are removed.
- Article pages are fetched only for new stories that are missing a summary or cover image.
- A source that is down is skipped for that run, and the log names it.
- If you remove a source from the list, its stories are deleted on the next run, except ones people have commented on, voted for or saved.
- Change the interval with `NEWS_INTERVAL_MIN`, or turn the schedule off with `NEWS_INGEST=off`. n8n can trigger a run with `POST /api/news/ingest` and the `x-api-key` header.

The first run on a fresh database adds about 400 stories.

### Topics

Every story gets one of ten categories: AI & ML, Programming, Startups & funding, Big Tech, Gadgets & mobile, Security & privacy, Science & space, Gaming, Crypto & fintech, and Policy & law. A keyword classifier in `server/src/news/categories.js` picks it from the title and summary, using the feed's usual topic to break ties.

- **Picking topics.** Readers pick up to three favourite topics. The picker opens on their first visit, and **Edit topics** reopens it. Picks are saved to the account when signed in, and in the browser otherwise.
- **For you.** Stories in your topics rank as if they were 36 hours newer, so they make up most of the deck while big stories from other topics still show up.
- **Mixing sources.** Each further story from the same site ranks 2 hours older than the one before it, so no single busy feed fills the deck.
- **One topic only.** Tap a topic in the strip to see only that topic, newest first.


## Keeping reviewers coming back

People stop using a review site once they're hired. Peer keeps the reviewers, who make it worth using, by showing them what their feedback led to and giving them credit that counts outside the app.

### Karma and levels

| Action | Karma |
| --- | --- |
| The author marks your comment fixed (taken back if it's reopened) | +3 |
| Your comment gets an upvote from someone else | +1 |
| Someone you reviewed reports an interview or offer | +10 each |
| Posting, AI suggestions, voting on your own things | 0 |

Levels: **Helper** at 15, **Expert** at 50 (can host live review hours in any room), **Mentor** at 150. The badge shows next to the reviewer's name on every comment. The thresholds live in `server/src/levels.js` and `client/src/levels.js`; change both together.

### "I got an interview"

On their own feedback post, the author can press **I got an interview** or **I got an offer** and optionally name the company. Everyone who commented on any version of that document gets +10 karma and a notification: "Your review helped Ada get an interview at Stripe." The post shows the result to everyone. Each kind counts once per document, so reporting it again changes only the company name. **Remove** takes back exactly the karma it gave.

### Review queue

**Review** in the top bar (`/review`) lists the newest version of every resume and deck that you haven't commented on yet, fewest comments first. Reviewers pick up to five roles they know (Software engineering, Frontend, Backend & infra, Data & ML, Product, Design, Marketing, Sales, Founders, Finance), and the queue matches them against each post's target role. Founders also see pitch decks. **Everything** shows all posts.

- **Give to get.** Authors who reviewed at least 2 other documents in the last 30 days rank first, marked "Reviews others". The sidebar shows how close you are.
- People who reported an offer drop out of the queue.

### Reviewer profiles

Every name links to a public profile (`/u/<id>`) with level, karma, documents reviewed, comments fixed, upvotes, and the interviews and offers their reviews led to. Applicants' names are never shown there, only the role and company. **Share on LinkedIn** and **Copy profile link** let reviewers show it off. Owners can edit their name, headline, LinkedIn link and review roles. Email is never shown.

### Live review hours

In a room, Experts (and the room's creator) can **Schedule** a live review: a name, start time, length and whether it repeats every week. Room members are notified when it's scheduled. People press **I'll be there**, and when it starts everyone who said so gets a "Live now" notification. While it's live the room and the review page show it with a **Join** button. Weekly events roll forward to the next week by themselves. A host can have up to 3 upcoming events.

### Sign in with Google, GitHub or LinkedIn

Each is optional and off until you set its keys. Every provider's button appears on the sign-in page by itself once its keys are set, and people can connect or disconnect each one under **Sign-in methods** on their own profile.

The redirect URL to register with each provider is `<PUBLIC_URL>/api/auth/<provider>/callback`. Locally `PUBLIC_URL` is `http://localhost:5173`, so for Google that's `http://localhost:5173/api/auth/google/callback`.

**Google**

1. In the Google Cloud console (https://console.cloud.google.com), create a project, then open **APIs & Services → OAuth consent screen**. Pick **External**, fill in the app name and support email, and add the scopes `openid`, `email` and `profile`.
2. Under **Credentials → Create credentials → OAuth client ID**, choose **Web application**. Add `http://localhost:5173` as an authorized JavaScript origin and `http://localhost:5173/api/auth/google/callback` as an authorized redirect URI (plus the same with your real domain for production).
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `server/.env` and restart the server.

While the consent screen is in **Testing**, only the test users you list can sign in. Publish it to let anyone in.

**GitHub**

1. Go to https://github.com/settings/developers → **OAuth Apps → New OAuth App**.
2. Set the homepage URL to `PUBLIC_URL` and the authorization callback URL to `<PUBLIC_URL>/api/auth/github/callback`. A GitHub OAuth app allows one callback URL, so make one app for local and one for production.
3. Generate a client secret, set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `server/.env`, and restart the server.

Peer asks GitHub for `read:user user:email` and uses the primary email only when GitHub marks it verified.

**LinkedIn**

Peer uses LinkedIn's OpenID Connect sign-in, which gives only the name, email and LinkedIn account id; job history isn't available without LinkedIn's partner program.

1. Create an app at https://www.linkedin.com/developers/apps. LinkedIn asks for a company page; a free one works.
2. Under **Products**, add **Sign In with LinkedIn using OpenID Connect**.
3. Under **Auth**, add the redirect URL `<PUBLIC_URL>/api/auth/linkedin/callback`.
4. Set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` in `server/.env`, then restart the server.

Accounts with LinkedIn connected show a small "in" mark next to their name.

**How it stays safe**

- Every sign-in is tied to the browser that started it (a signed `state` plus a short-lived cookie), so another site can't sign you into someone else's account. A `state` from one provider is rejected by another.
- After sign-in, people only ever go back to a page on Peer, never to another site.
- If a Peer account already uses the same email, the sign-in is refused and the person is asked to sign in the way they signed up and connect the new provider from their profile. Peer doesn't verify emails at sign-up, so matching by email alone would let someone who registered that email first keep a way into the account.
- Disconnecting a provider is only possible when the account keeps another way in: a password or another connected provider.
