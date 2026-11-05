# Peer

[![CI](https://github.com/YashThokal777/Peer/actions/workflows/ci.yml/badge.svg)](https://github.com/YashThokal777/Peer/actions/workflows/ci.yml)

**Live: [peer-077a.onrender.com](https://peer-077a.onrender.com)** (free hosting, so the first visit after a quiet spell takes about 50 seconds to wake up)

Peer is a place to get line-by-line feedback on your resume or pitch deck. Upload a PDF, and reviewers drop pins on the exact line they mean and discuss each one in a thread, live, like comments in Figma. Around that sit community rooms, a swipeable AI and tech news reader, and a karma system that credits reviewers when the people they helped land interviews.

![Peer landing page](docs/screenshots/landing.png)

| Pinned review on a resume | News reader |
| --- | --- |
| ![A resume with five numbered pins and their comment threads](docs/screenshots/review.png) | ![The AI and tech news reader](docs/screenshots/news.png) |

## What I built

- **Pinned, threaded feedback on PDFs and images.** Pins are stored as fractions of the page, so they land on the same word at any screen size. Comments can be tagged (Impact, Typo, Formatting, Too long, Strong point), resolved and reopened.
- **Real-time collaboration.** Socket.io carries presence, live cursors, typing indicators and every new pin, reply and vote. It recovers missed events after short network drops.
- **Versioned documents.** v2 and v3 link back to earlier versions with a side-by-side compare. Reviewers are notified, and open comments carry over with **Mark fixed**.
- **A reason for reviewers to come back.** Karma for fixed and upvoted comments, levels, public reviewer profiles, a review queue matched to each reviewer's roles, and "I got an interview" credits.
- **AI rewrite suggestions, free by default.** The browser reads the words under a pin (from the PDF's text layer, or by OCR for images), sends only that text and the comment to Groq, and posts the rewrite as a reply people can vote on. A number guard swaps any made-up metric for a placeholder. Claude, which reads a page image instead, is the paid option.
- **Privacy before posting.** Peer finds the name, email, phone and links on the page, then rebuilds the PDF from page images so hidden text is really gone.
- **A news reader.** Pulls from about 40 RSS feeds and Hacker News, removes duplicates, sorts stories into ten topics, and ranks them toward each reader's picks.
- **Sign-in with email, Google or GitHub**, with login-CSRF protection and no account takeover by matching email.
- **A scroll-driven landing page** in three.js and Lenis.

## Tech stack

| Layer | Choices |
| --- | --- |
| Client | React 18, Vite, React Router, pdf.js, pdf-lib, Socket.io client, three.js, Lenis |
| Server | Node 22, Express, Socket.io, JWT auth (bcrypt), Helmet, rate limiting, Multer |
| Data | PostgreSQL (Neon) in production; embedded PGlite for zero-setup development and the tests |
| Files | Postgres by default (free, survives redeploys), or Cloudflare R2 / any S3-compatible bucket; local disk in development |
| AI | Groq (`openai/gpt-oss-120b`, free tier) with pdf.js text and Tesseract.js OCR in the browser; Anthropic Claude via the official SDK as the paid option |
| Ops | Render (web service), GitHub Actions (tests and build on every push), n8n (optional news pipeline) |

## Architecture

```mermaid
flowchart LR
  B[React app] -- "REST + JWT" --> API[Express API]
  API -- "broadcasts committed changes" --> WS[Socket.io]
  WS -- "presence, cursors, live updates" --> B
  API --> DB[(PostgreSQL / PGlite)]
  API --> S3[(Uploads: Postgres or S3 bucket)]
  API --> AI[Groq or Claude API]
  API --> OAuth[Google / GitHub OAuth]
  N8N[n8n / RSS + HN ingest] -- "POST /api/posts (x-api-key)" --> API
```

- **REST is the source of truth for writes.** Every change is validated and runs in a transaction. Socket.io only broadcasts the committed result, plus short-lived signals (presence, cursors, typing) that are never stored.
- **One service in production.** Express serves the API, the WebSocket and the built React app, so there is no cross-origin setup.
- **Uploads go through the server.** The browser always loads `/uploads/<name>` from Peer, which reads it from the database or the bucket. Storage stays private, and pdf.js never needs cross-origin access.

## Reliability decisions

| Problem | Approach |
| --- | --- |
| Double clicks or retries double-count votes | Votes are "set state" (`PUT {voted: true}`), not toggles. A `(target, user)` primary key plus a conditional counter update in one transaction make concurrent votes race-free without Redis. |
| REST response and socket echo arrive in either order | All client state is keyed by id. Optimistic items carry a `client_nonce` that the server echoes back, so the temporary copy is swapped for the real one exactly once. |
| A send fails | Optimistic comments show "not sent" with Retry and Discard. A failed pin returns its text to the draft, so nothing typed is lost. |
| The network drops | Socket.io connection-state recovery replays missed events after short gaps. Otherwise the client rejoins and refetches. The header shows Live or Reconnecting. |
| n8n reruns or retries | `UNIQUE (room_id, source_url)` makes ingestion idempotent. Duplicates return `200 {duplicate: true}`. |
| Feed pages shift as new posts arrive | Keyset pagination on `(created_at, id)`, with the cursor holding Postgres' full-precision timestamp. |
| Fake or hostile uploads | The server checks the MIME type and the file's magic bytes, caps files at 10 MB, uses random names, and only serves names it generated. |
| Uploads lost on redeploy | With `DATABASE_URL` set, files are stored in Postgres (or in a bucket when `S3_BUCKET` is set), never on the host's disk. A failed post removes anything it already stored. |
| Running out of free storage | In database mode, new uploads pause with a clear message once files reach `UPLOAD_DB_MAX_MB` (350 MB by default), so Neon's 0.5 GB free plan never fills up with files. |
| Pin + first comment half-written | Created in one transaction, so no orphaned pins. |
| Two dev servers on one embedded DB | A PID lock file refuses the second process, because sharing the directory corrupts PGlite. |

## Tests

```bash
npm test
```

34 API tests run against the real Express app with an in-memory Postgres (PGlite), in about 10 seconds. No services or keys needed. They cover:

- **Auth:** sign-up, sign-in, duplicate emails, password rules, bot accounts, rate limiting.
- **Google and GitHub sign-in** against a fake provider: account creation, login CSRF, state replay across providers, open redirects, account takeover by email, connecting and disconnecting.
- **Posts and comments:** permissions, idempotent votes, replies, reputation.
- **Uploads:** magic-byte checks, versions, path traversal, file cleanup, and the S3 path against a fake bucket.

GitHub Actions runs the tests and the client build on every push and pull request.

## Run it locally

Needs Node 22+. No database setup: without `DATABASE_URL` the server uses an embedded Postgres (PGlite) stored in `server/data/`.

```bash
npm run install:all
npm run dev            # API on :4000, web on http://localhost:5173
```

Two demo accounts are seeded in development (see `server/src/seed.js`). Sign in as one in a normal window and the other in a private window to try live collaboration: presence, cursors, pins, replies and votes sync instantly.

The server fills the AI / Tech News room by itself: it ingests news 3 seconds after it starts and again every 30 minutes. To run an ingest right now:

```bash
npm --prefix server run ingest:news
```

## Deploy

The live site runs as one Render web service with a Neon Postgres database.

| Setting | Value |
| --- | --- |
| Build command | `npm --prefix server install && npm --prefix client install --include=dev && npm --prefix client run build` |
| Start command | `npm --prefix server start` |
| Health check | `/api/health` |

Environment variables (see `server/.env.example`):

- `NODE_ENV=production`, `DATABASE_URL` and `DATABASE_SSL=true`. Use real Postgres in production, because PGlite is single-process.
- `JWT_SECRET` and `INGEST_API_KEY`: long random strings. The server refuses to start in production without `JWT_SECRET`.
- `CLIENT_ORIGIN` and `PUBLIC_URL`: the site's address, such as `https://peer-077a.onrender.com`.
- Optional: `GOOGLE_*`, `GITHUB_*` and `LINKEDIN_*` for social sign-in, and `GROQ_API_KEY` (free) or `ANTHROPIC_API_KEY` for AI rewrites.

### Where uploads are kept

With `DATABASE_URL` set (Render + Neon), uploads are stored in an `uploads` table in Postgres. That needs no extra account or card and survives restarts and redeploys. Neon's free plan has 0.5 GB in total, so Peer stops taking new files once they reach `UPLOAD_DB_MAX_MB` (default 350) and tells the uploader storage is full. A typical resume PDF is 100–500 KB, so that's roughly a thousand or more uploads.

For more room, move to a bucket (Cloudflare R2, AWS S3, MinIO). Set these and redeploy:

```
S3_BUCKET=peer-uploads
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com   # leave out for AWS and set S3_REGION
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
```

Files already in the database aren't copied to the bucket. `UPLOAD_STORAGE=db|s3|disk` overrides the automatic choice, and for MinIO also set `S3_FORCE_PATH_STYLE=true`. The server's start-up log says which one is in use (`uploads: db`, `s3` or `disk`).

## n8n

Import `n8n/peer-news-workflow.json`. Set the env vars `PEER_URL` and `PEER_INGEST_API_KEY` (matching the server's `INGEST_API_KEY`). It runs every 2 hours: Hacker News, then short summaries, then `POST /api/posts`. HTTP nodes retry 3 times.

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
- **Suggest a rewrite (AI).** On an open thread, Peer sends the text under the pin (or, with Claude, a crop of the page) and the comment to the AI, then posts a rewrite as an "AI suggestion" reply that people can upvote or copy. It never makes up numbers and uses placeholders like `[X%]` instead.

### Turning on AI rewrites

**Free (Groq).** Set `GROQ_API_KEY` (from https://console.groq.com/keys) and restart. The browser reads the pinned line and up to six nearby lines: from the PDF's text layer, split at wide gaps so two-column layouts stay apart, or with Tesseract.js OCR for images and flattened PDFs (loaded only when needed). Only that text goes to Groq. The model must use bracketed placeholders for anything it doesn't know, the server replaces any number that isn't in the source with `[X]`, `[X%]` or `[$X]`, pinned text that tries to give the model orders is rejected, and each reply ends with the text Peer read so people can see if the wrong line was picked. The free tier allows about 1,000 requests and 200K tokens a day (roughly 375 suggestions); when that runs out, the button says to try again tomorrow. `GROQ_MODEL` picks another model. `server/scripts/try-rewrite.js` runs 16 sample cases against your key and writes a report.

**Claude.** If `GROQ_API_KEY` isn't set, set `ANTHROPIC_API_KEY` in the server's environment and restart it. With neither key set, the button is hidden. Requests use `claude-opus-5-5` with low effort and are limited to 6 per minute per user. Server-side fallbacks are on (`server-side-fallback-2026-07-01`, `fallbacks: 'default'`), so if the primary model declines a request, the API retries it on a suitable fallback model. If every model in the chain declines, the button says it couldn't suggest a rewrite. Remove those two fields in `server/src/ai.js` to turn this off.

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

## Sign in with Google, GitHub or LinkedIn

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
