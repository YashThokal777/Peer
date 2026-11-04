// Where the news room gets its stories. `hint` is the feed's usual beat and
// only breaks ties in the classifier. A feed that is down or changes format is
// skipped for that run; the others still post.

export const RSS_SOURCES = [
  // AI
  { name: 'MIT Technology Review', url: 'https://www.technologyreview.com/feed/', hint: 'ai' },
  { name: 'TechCrunch AI', url: 'https://techcrunch.com/category/artificial-intelligence/feed/', hint: 'ai' },
  { name: 'VentureBeat AI', url: 'https://venturebeat.com/category/ai/feed/', hint: 'ai' },
  { name: 'OpenAI', url: 'https://openai.com/news/rss.xml', hint: 'ai' },
  { name: 'Google AI', url: 'https://blog.google/technology/ai/rss/', hint: 'ai' },
  { name: 'Hugging Face', url: 'https://huggingface.co/blog/feed.xml', hint: 'ai' },
  { name: 'Simon Willison', url: 'https://simonwillison.net/atom/everything/', hint: 'ai' },
  { name: 'The Decoder', url: 'https://the-decoder.com/feed/', hint: 'ai' },
  // General tech
  { name: 'TechCrunch', url: 'https://techcrunch.com/feed/', hint: 'startups' },
  { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', hint: 'bigtech' },
  { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index', hint: 'science' },
  { name: 'Wired', url: 'https://www.wired.com/feed/rss', hint: 'bigtech' },
  { name: 'Engadget', url: 'https://www.engadget.com/rss.xml', hint: 'gadgets' },
  { name: 'The Next Web', url: 'https://thenextweb.com/feed', hint: 'bigtech' },
  { name: 'Techmeme', url: 'https://www.techmeme.com/feed.xml', hint: 'bigtech' },
  { name: 'Gizmodo', url: 'https://gizmodo.com/rss', hint: 'gadgets' },
  { name: 'The Register', url: 'https://www.theregister.com/headlines.atom', hint: 'dev' },
  // Gadgets
  { name: '9to5Mac', url: 'https://9to5mac.com/feed/', hint: 'gadgets' },
  { name: '9to5Google', url: 'https://9to5google.com/feed/', hint: 'gadgets' },
  { name: 'Electrek', url: 'https://electrek.co/feed/', hint: 'gadgets' },
  // Programming
  { name: 'GitHub Blog', url: 'https://github.blog/feed/', hint: 'dev' },
  { name: 'Lobsters', url: 'https://lobste.rs/rss', hint: 'dev' },
  // Security
  { name: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/', hint: 'security' },
  { name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/', hint: 'security' },
  { name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews', hint: 'security' },
  // Science & space
  { name: 'Space.com', url: 'https://www.space.com/feeds/all', hint: 'science' },
  { name: 'Phys.org Technology', url: 'https://phys.org/rss-feed/technology-news/', hint: 'science' },
  // Gaming
  { name: 'Polygon', url: 'https://www.polygon.com/rss/index.xml', hint: 'gaming' },
  { name: 'Kotaku', url: 'https://kotaku.com/rss', hint: 'gaming' },
  // Crypto & fintech
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', hint: 'crypto' },
];

// Hacker News through the Algolia API: the front page plus topic searches
// from the last week with real traction (points > 40).
export const HN_QUERIES = [
  { query: null, hint: 'dev' },
  { query: 'AI', hint: 'ai' },
  { query: 'LLM', hint: 'ai' },
  { query: 'OpenAI', hint: 'ai' },
  { query: 'Anthropic', hint: 'ai' },
  { query: 'startup', hint: 'startups' },
  { query: 'security', hint: 'security' },
  { query: 'Apple', hint: 'bigtech' },
  { query: 'Rust', hint: 'dev' },
  { query: 'SpaceX', hint: 'science' },
];
