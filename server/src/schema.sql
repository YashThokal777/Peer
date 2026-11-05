-- Peer schema. Idempotent: safe to run on every boot.

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text,
  avatar_url    text,
  is_bot        boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rooms (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  topic       text NOT NULL DEFAULT 'general',
  description text NOT NULL DEFAULT '',
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS room_members (
  room_id   uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS posts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id       uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  author_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  type          text NOT NULL CHECK (type IN ('discussion', 'feedback_request')),
  asset_type    text CHECK (asset_type IN ('resume', 'pitch_deck', 'landing_page', 'linkedin')),
  title         text NOT NULL DEFAULT '',
  content       text NOT NULL DEFAULT '',
  image_url     text,
  asset_mime    text,
  source_url    text,
  upvotes       integer NOT NULL DEFAULT 0,
  comment_count integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (type = 'discussion' OR asset_type IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS posts_room_feed_idx ON posts (room_id, created_at DESC, id DESC);
-- Makes news ingestion idempotent: n8n can retry without creating duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS posts_room_source_uniq ON posts (room_id, source_url) WHERE source_url IS NOT NULL;

-- x / y are normalised to 0..1 of the rendered page, so pins land in the same
-- spot on every screen size. `page` lets multi-page PDFs / decks carry pins.
CREATE TABLE IF NOT EXISTS pins (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  page       integer NOT NULL DEFAULT 0 CHECK (page >= 0),
  x          double precision NOT NULL CHECK (x >= 0 AND x <= 1),
  y          double precision NOT NULL CHECK (y >= 0 AND y <= 1),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pins_post_idx ON pins (post_id);

CREATE TABLE IF NOT EXISTS comments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id           uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  pin_id            uuid REFERENCES pins(id) ON DELETE CASCADE,
  user_id           uuid REFERENCES users(id) ON DELETE SET NULL,
  text              text NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  upvotes           integer NOT NULL DEFAULT 0,
  parent_comment_id uuid REFERENCES comments(id) ON DELETE CASCADE,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_post_idx ON comments (post_id, created_at);

-- One row per (target, user). The primary key is what makes concurrent
-- upvotes race-free: a double click or a retried request can never count twice.
CREATE TABLE IF NOT EXISTS comment_votes (
  comment_id uuid NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (comment_id, user_id)
);

CREATE TABLE IF NOT EXISTS post_votes (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

-- News cards: a cover image scraped from the article's og:image (optional).
ALTER TABLE posts ADD COLUMN IF NOT EXISTS cover_url text;

-- "Save for later" in the news reader. Private to each user.
CREATE TABLE IF NOT EXISTS post_saves (
  post_id    uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS post_saves_user_idx ON post_saves (user_id, created_at DESC);

-- ---------- Roast my resume ----------
-- Comment tags: what kind of note a pin is (typo, impact, …). Validated in the API.
ALTER TABLE pins ADD COLUMN IF NOT EXISTS tag text;
-- How the poster wants to be reviewed, and what they're applying for.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS roast_level text;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS target_role text;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS job_description text;
-- Versions: v2, v3… of one document share version_root (v1's id).
ALTER TABLE posts ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS version_root uuid REFERENCES posts(id) ON DELETE SET NULL;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS pinged_at timestamptz;
CREATE INDEX IF NOT EXISTS posts_version_root_idx ON posts (version_root);
-- Suggestions written by the AI rewrite helper.
ALTER TABLE comments ADD COLUMN IF NOT EXISTS is_ai boolean NOT NULL DEFAULT false;
-- Reviewer reputation, kept as a running total (see routes/posts.js).
ALTER TABLE users ADD COLUMN IF NOT EXISTS reputation integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS post_scores (
  post_id    uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  clarity    smallint NOT NULL CHECK (clarity BETWEEN 1 AND 5),
  impact     smallint NOT NULL CHECK (impact BETWEEN 1 AND 5),
  format     smallint NOT NULL CHECK (format BETWEEN 1 AND 5),
  relevance  smallint NOT NULL CHECK (relevance BETWEEN 1 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  post_id    uuid REFERENCES posts(id) ON DELETE CASCADE,
  actor_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, created_at DESC);
-- Whether this pin's resolve points (+3) are currently counted, so a reopen takes back exactly what was given.
ALTER TABLE pins ADD COLUMN IF NOT EXISTS credited boolean NOT NULL DEFAULT false;

-- News categories: one primary category per story, the original publish time
-- (feeds are ingested in batches, so created_at isn't when the story broke),
-- and each reader's up-to-three favourite categories.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS category text;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS source_name text;
CREATE INDEX IF NOT EXISTS posts_room_category_idx ON posts (room_id, category);
ALTER TABLE users ADD COLUMN IF NOT EXISTS news_categories text[] NOT NULL DEFAULT '{}';

-- ---------- Engagement: outcomes, karma levels, review queue, profiles, events ----------
-- "I got the interview": one row per kind per document (all versions share root_id).
-- Each reviewer credited for an outcome is recorded, so removing it takes back exactly what was given.
CREATE TABLE IF NOT EXISTS outcomes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  root_id    uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  post_id    uuid REFERENCES posts(id) ON DELETE SET NULL,
  author_id  uuid REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('interview', 'offer')),
  company    text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (root_id, kind)
);
CREATE TABLE IF NOT EXISTS outcome_credits (
  outcome_id uuid NOT NULL REFERENCES outcomes(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points     integer NOT NULL,
  PRIMARY KEY (outcome_id, user_id)
);
CREATE INDEX IF NOT EXISTS outcome_credits_user_idx ON outcome_credits (user_id);

-- Public profile and reviewer preferences.
ALTER TABLE users ADD COLUMN IF NOT EXISTS headline text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS linkedin_url text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS review_roles text[] NOT NULL DEFAULT '{}';
-- Sign in with LinkedIn (OpenID Connect): the stable subject id from LinkedIn.
ALTER TABLE users ADD COLUMN IF NOT EXISTS linkedin_sub text;
CREATE UNIQUE INDEX IF NOT EXISTS users_linkedin_sub_uniq ON users (linkedin_sub) WHERE linkedin_sub IS NOT NULL;
-- Sign in with Google and GitHub: each provider's stable account id.
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub text;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_uniq ON users (google_sub) WHERE google_sub IS NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS github_sub text;
CREATE UNIQUE INDEX IF NOT EXISTS users_github_sub_uniq ON users (github_sub) WHERE github_sub IS NOT NULL;

-- Notifications that point somewhere other than a post (a room, a profile).
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS link text;

-- Live review hours: scheduled in a room, optionally repeating every week.
CREATE TABLE IF NOT EXISTS events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id      uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  host_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  title        text NOT NULL,
  description  text NOT NULL DEFAULT '',
  starts_at    timestamptz NOT NULL,
  duration_min integer NOT NULL DEFAULT 60 CHECK (duration_min BETWEEN 15 AND 240),
  weekly       boolean NOT NULL DEFAULT true,
  reminded_for timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_room_idx ON events (room_id);
CREATE TABLE IF NOT EXISTS event_rsvps (
  event_id   uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);

-- Uploaded files, when UPLOAD_STORAGE is 'db' (the default with DATABASE_URL and no S3 bucket).
CREATE TABLE IF NOT EXISTS uploads (
  name       text PRIMARY KEY,
  mime       text NOT NULL,
  size       integer NOT NULL,
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
