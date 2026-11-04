// News categories and a keyword classifier. Each story gets one primary
// category: title matches count three times as much as summary matches, and
// the feed's own beat (e.g. a security site) breaks ties.

export const CATEGORIES = [
  { id: 'ai', label: 'AI & ML' },
  { id: 'dev', label: 'Programming' },
  { id: 'startups', label: 'Startups & funding' },
  { id: 'bigtech', label: 'Big Tech' },
  { id: 'gadgets', label: 'Gadgets & mobile' },
  { id: 'security', label: 'Security & privacy' },
  { id: 'science', label: 'Science & space' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'crypto', label: 'Crypto & fintech' },
  { id: 'policy', label: 'Policy & law' },
];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

const KEYWORDS = {
  ai: ['ai', 'a.i.', 'artificial intelligence', 'machine learning', 'deep learning', 'neural', 'llm', 'llms', 'gpt', 'chatgpt',
    'openai', 'anthropic', 'claude', 'gemini', 'deepmind', 'mistral', 'llama', 'copilot', 'chatbot', 'agents?', 'agentic',
    'transformer', 'diffusion', 'midjourney', 'hugging face', 'inference', 'fine-tun\\w*', 'genai', 'generative', 'model weights',
    'reasoning model', 'rag', 'embeddings?', 'nvidia', 'gpus?', 'tpus?', 'superintelligence', 'agi'],
  dev: ['programming', 'programmer', 'developers?', 'open source', 'open-source', 'github', 'gitlab', 'rust', 'python', 'javascript',
    'typescript', 'golang', 'go \\d', 'java', 'kotlin', 'swift', 'c\\+\\+', 'compiler', 'linux', 'kernel', 'database', 'postgres\\w*',
    'sqlite', 'api', 'framework', 'react', 'node\\.?js', 'webassembly', 'wasm', 'kubernetes', 'docker', 'devops', 'terminal',
    'emacs', 'vim', 'git', 'library', 'npm', 'algorithm', 'software engineering', 'debugging', 'browser engine', 'css', 'html'],
  startups: ['startups?', 'founders?', 'funding', 'raises', 'raised', 'series [a-e]', 'seed round', 'venture', 'vc', 'valuation',
    'unicorn', 'y combinator', 'yc', 'acquires', 'acquisition', 'acquired', 'ipo', 'layoffs?', 'investors?', 'pre-seed'],
  bigtech: ['apple', 'google', 'alphabet', 'microsoft', 'meta', 'facebook', 'amazon', 'aws', 'netflix', 'tesla', 'x corp', 'twitter',
    'tiktok', 'bytedance', 'samsung', 'intel', 'amd', 'oracle', 'ibm', 'salesforce', 'uber', 'spotify', 'musk', 'zuckerberg',
    'nadella', 'pichai', 'tim cook', 'bezos', 'earnings', 'quarterly'],
  gadgets: ['iphone', 'ipad', 'mac', 'macbook', 'android', 'pixel', 'galaxy', 'smartphones?', 'phones?', 'laptops?', 'tablets?',
    'wearables?', 'watch', 'headphones', 'earbuds', 'airpods', 'camera', 'tv', 'oled', 'chip', 'chips', 'processor', 'snapdragon',
    'gadgets?', 'vision pro', 'headset', 'vr', 'ar glasses', 'smart home', 'ev', 'electric vehicles?', 'battery', 'review'],
  security: ['security', 'hack\\w*', 'breach', 'vulnerabilit\\w*', 'exploit\\w*', 'malware', 'ransomware', 'phishing', 'zero-day',
    'cve-\\d+', 'patch', 'privacy', 'surveillance', 'encryption', 'spyware', 'botnet', 'ddos', 'leak\\w*', 'cyber\\w*', 'passwords?',
    'backdoor', 'infosec', 'stolen data', 'scam\\w*'],
  science: ['science', 'scientists?', 'research\\w*', 'study', 'physics', 'quantum', 'space', 'nasa', 'spacex', 'rocket', 'satellite',
    'mars', 'moon', 'telescope', 'astronom\\w*', 'climate', 'energy', 'fusion', 'nuclear', 'biology', 'genome', 'crispr', 'medical',
    'brain', 'cancer', 'vaccine', 'math\\w*', 'chemistry', 'solar', 'planet\\w*', 'asteroid', 'orbit'],
  gaming: ['games?', 'gaming', 'gamers?', 'xbox', 'playstation', 'ps5', 'nintendo', 'switch 2', 'steam', 'valve', 'esports',
    'console', 'unreal engine', 'unity', 'game developers?', 'roblox', 'minecraft', 'fortnite'],
  crypto: ['crypto\\w*', 'bitcoin', 'ethereum', 'blockchain', 'web3', 'nft', 'stablecoin', 'defi', 'coinbase', 'binance', 'fintech',
    'payments?', 'stripe', 'banking', 'bank', 'trading', 'stocks?'],
  policy: ['regulat\\w*', 'law', 'laws', 'lawsuit', 'sued', 'sues', 'court', 'judge', 'ftc', 'doj', 'antitrust', 'congress',
    'senate', 'eu', 'european commission', 'gdpr', 'dma', 'ban', 'bans', 'banned', 'government', 'policy', 'legislation', 'bill',
    'copyright', 'tariffs?', 'export controls?', 'election', 'fcc', 'supreme court', 'settlement'],
};

const PATTERNS = Object.fromEntries(
  Object.entries(KEYWORDS).map(([id, words]) => [id, new RegExp(`(^|[^a-z0-9])(${words.join('|')})(?=$|[^a-z0-9])`, 'gi')]),
);
const hits = (re, text) => (text.match(re) || []).length;

export function classify({ title = '', summary = '', hint = null }) {
  let best = null, bestScore = 0;
  for (const id of CATEGORY_IDS) {
    let score = hits(PATTERNS[id], title) * 3 + hits(PATTERNS[id], summary);
    if (id === hint) score += 1.5;
    if (score > bestScore) { best = id; bestScore = score; }
  }
  return best || hint || 'bigtech';
}

/** Validate a user's picks: up to three known category ids, no repeats. */
export function cleanPicks(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v) => CATEGORY_IDS.includes(v)))].slice(0, 3);
}
