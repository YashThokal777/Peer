// Peer's landing page. Smooth scrolling (Lenis) drives everything from one
// animation frame: a 3D pin that travels through the page (in front of the
// big words at the top and bottom, behind everything else), a review frame
// that grows to fill the screen, a statement that lights up word by word,
// a sticky "why", a sideways grid of Peer's screens, and a zoom through the
// letter I of "PEER REVIEWED" into a paper-white ending.
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { useAuth } from '../app-context.jsx';
import { Icon } from '../components/ui.jsx';
import { createScene } from './scene.js';
import './landing.css';

const clamp01 = (t) => Math.min(Math.max(t, 0), 1);
const range = (t, a, b) => clamp01((t - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => 1 - (1 - t) ** 3;

// Hero wordmark letters drift at slightly different speeds.
const WORD = [['P', 0.08], ['e', -0.04], ['e', 0.12], ['r', 0.02]];

// The comment bubble in the hero types these out, one after another.
const COMMENTS = [
  '“Led a team”: how many people?',
  'Put the 40% number first.',
  'Cut this line. Bullet 2 says it.',
  'Which stack? Name it.',
];

const STATEMENT = 'Peer is a review room for resumes and pitch decks, built on one idea: feedback should point at the line it’s about.';

const WHY = [
  { t: 'Pins on the exact line', d: 'Reviewers click the sentence that needs work and say why. No more “looks good, maybe tighten it up”.' },
  { t: 'Versions you can compare', d: 'Post v2 and every pin carries over. See which comments you fixed and what changed between drafts.' },
  { t: 'Reviewers who come back', d: 'Karma, levels and a public profile that shows how many interviews their reviews led to.' },
  { t: 'Live review hours', d: 'Experts host weekly sessions in a room. Drop your resume in and get it roasted in real time.' },
];

export default function Landing() {
  const { user } = useAuth();
  const rootRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    const root = rootRef.current;
    const q = (s) => root.querySelector(s);
    const qa = (s) => [...root.querySelectorAll(s)];
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finePointer = window.matchMedia('(pointer: fine)').matches;
    root.classList.toggle('reduce', reduce);

    let scene = null;
    try { scene = createScene(canvasRef.current, { reducedMotion: reduce }); } catch (e) {
      // No WebGL: the page still works, just without the pin.
      console.warn('3D background off:', e);
    }

    const lenis = reduce ? null : new Lenis({ lerp: 0.09, smoothWheel: true });
    const bar = q('.lp-progress span');
    const letters = qa('.lp-word span');
    const typed = q('.lp-typed-text');
    const hero = q('.lp-hero');
    const reel = q('.lp-reel');
    const frame = q('.lp-reel-frame');
    const reelPins = qa('.lp-reel .rpin');
    const statement = q('.lp-statement-sec');
    const words = qa('.lp-big-statement .w');
    const why = q('.lp-why');
    const gallery = q('.lp-gallery');
    const track = q('.lp-track');
    const enter = q('.lp-enter');
    const lines = q('.lp-enter-lines');
    const word = q('.lp-enter-word');
    const stem = q('.lp-enter-word .stem');
    const paper = q('.lp-paper');
    const footer = q('.lp-footer');
    const toned = qa('[data-tone]:not(.landing)');
    const cursor = q('.lp-cursor');
    const head = q('.lp-top');
    const footGap = q('.lp-footer-word .gap');
    const footWord = q('.lp-footer-word');
    const canvas = canvasRef.current;
    let lastBlur = 0;

    // Zoom from the middle of the I's stem, so the letter swallows the screen.
    function placeOrigin() {
      const x = stem.offsetLeft + stem.offsetWidth / 2;
      const y = stem.offsetTop + stem.offsetHeight * 0.52;
      word.style.transformOrigin = `${x}px ${y}px`;
    }
    placeOrigin();
    document.fonts?.ready.then(placeOrigin);
    window.addEventListener('resize', placeOrigin);

    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }, { threshold: 0.25 });
    qa('.lp-reveal').forEach((el) => io.observe(el));

    // Cursor blob: follows the pointer with a little lag, grows over links.
    const ptr = { x: 0, y: 0, cx: 0, cy: 0, seen: false };
    const onMove = (e) => {
      if (!ptr.seen) { ptr.cx = e.clientX; ptr.cy = e.clientY; }
      ptr.x = e.clientX; ptr.y = e.clientY; ptr.seen = true;
    };
    const onOver = (e) => cursor.classList.toggle('big', !!e.target.closest('a, button'));
    const useCursor = finePointer && !reduce;
    if (useCursor) {
      window.addEventListener('pointermove', onMove, { passive: true });
      root.addEventListener('pointerover', onOver);
    }

    // Grid cells tilt toward the pointer.
    const onTilt = (e) => {
      const card = e.target.closest('.lp-card');
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--rx', `${((e.clientY - r.top) / r.height - 0.5) * -8}deg`);
      card.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 10}deg`);
    };
    const onTiltOut = (e) => {
      const card = e.target.closest('.lp-card');
      if (card && !card.contains(e.relatedTarget)) { card.style.removeProperty('--rx'); card.style.removeProperty('--ry'); }
    };
    if (useCursor) {
      track.addEventListener('pointermove', onTilt);
      track.addEventListener('pointerout', onTiltOut);
    }

    // How far through a tall section we are: 0 when its top hits the top of
    // the screen, 1 when its bottom reaches the bottom.
    const progress = (el) => {
      const r = el.getBoundingClientRect();
      return clamp01(-r.top / Math.max(r.height - window.innerHeight, 1));
    };
    const top = (el) => el.getBoundingClientRect().top + window.scrollY;

    let raf = 0;
    let lastY = window.scrollY;
    let lastTyped = '';
    let lastLit = -1;
    function tick(t) {
      lenis?.raf(t);
      const y = window.scrollY;
      const vh = window.innerHeight;
      const max = Math.max(document.documentElement.scrollHeight - vh, 1);
      const velocity = lenis ? lenis.velocity : y - lastY;
      lastY = y;
      bar.style.transform = `scaleX(${y / max})`;

      // Hero: letters drift, and the comment bubble types.
      if (!reduce) {
        for (const el of letters) el.style.transform = `translate3d(0, ${-y * Number(el.dataset.speed)}px, 0)`;
        const cycle = 4200;
        const phrase = COMMENTS[Math.floor(t / cycle) % COMMENTS.length];
        const text = phrase.slice(0, Math.floor((t % cycle) / 45));
        if (text !== lastTyped) { typed.textContent = text; lastTyped = text; }
      }

      // Review frame: grows from an inset card to the full screen; pins drop in.
      const narrow = window.innerWidth <= 760;
      const rp = reduce ? 1 : progress(reel);
      const g = ease(range(rp, 0, 0.55));
      frame.style.width = `${lerp(narrow ? 86 : 62, 100, g)}vw`;
      frame.style.height = `${lerp(narrow ? 56 : 60, 100, g)}vh`;
      frame.style.borderRadius = `${lerp(28, 0, g)}px`;
      reelPins.forEach((pin, i) => pin.classList.toggle('on', rp > 0.18 + i * 0.14));

      // Statement lights up word by word as it passes the middle of the screen.
      const sr = statement.getBoundingClientRect();
      const lit = reduce ? words.length : Math.round(range(vh * 0.8 - sr.top, 0, sr.height * 0.9) * words.length);
      if (lit !== lastLit) { words.forEach((w, i) => w.classList.toggle('lit', i < lit)); lastLit = lit; }

      // Sideways grid: vertical scroll moves the track left.
      const gp = progress(gallery);
      track.style.transform = !narrow && !reduce ? `translate3d(${-(track.scrollWidth - window.innerWidth) * gp}px, 0, 0)` : '';

      // Enter: the lines scroll away, then PEER REVIEWED grows until its I fills the screen.
      const ep = reduce ? 0 : progress(enter);
      lines.style.transform = `translate3d(0, ${-range(ep, 0, 0.32) * 115}vh, 0)`;
      lines.style.opacity = String(1 - range(ep, 0.22, 0.34));
      const zoom = range(ep, 0.3, 0.88);
      word.style.transform = `scale(${reduce ? 1 : Math.pow(140, zoom * zoom)})`;
      word.style.setProperty('--fill', String(range(zoom, 0.25, 0.7)));
      enter.style.setProperty('--white', String(range(ep, 0.84, 0.92)));

      // Page colour follows the section in the middle of the screen.
      let tone = 'flood';
      for (const el of toned) {
        const r = el.getBoundingClientRect();
        if (r.top <= vh * 0.5 && r.bottom > vh * 0.5) { tone = el.dataset.tone; break; }
      }
      // Once the I has filled the screen, the page is already paper.
      if (ep >= 0.9 && tone === 'dark' && y < top(paper)) tone = 'paper';
      // Once the review frame fills the screen, it is the page.
      if (tone === 'flood' && g > 0.92 && reel.getBoundingClientRect().bottom > vh * 0.5 && reel.getBoundingClientRect().top <= 0) tone = 'dark';
      if (root.dataset.tone !== tone) root.dataset.tone = tone;
      const fr = frame.getBoundingClientRect();
      const onDark = tone === 'flood' && fr.top < 64 && fr.bottom > 64;
      const headTone = onDark ? 'dark' : '';
      if (head.dataset.on !== headTone) head.dataset.on = headTone;
      head.classList.toggle('scrolled', y > 40);

      // The objects sit behind the Peer wordmark, and in front of the footer words.
      const ft = top(footer);
      root.classList.toggle('pin-front', y > ft - vh * 0.55);

      // Where the 3D pin is in its journey (see the keyframes in scene.js).
      if (scene) {
        const marks = [0, top(reel), top(statement) - vh * 0.3, top(why) - vh * 0.4, top(gallery),
          top(enter) + (enter.offsetHeight - vh) * 0.28, top(paper) - vh * 0.1, ft - vh * 0.5];
        let stage = 0;
        for (let i = 0; i < marks.length - 1; i++) {
          if (y >= marks[i]) stage = i + clamp01((y - marks[i]) / Math.max(marks[i + 1] - marks[i], 1));
        }
        const landed = range(y, top(paper) - vh * 0.6, top(paper) + vh * 0.1) * (1 - range(y, ft - vh, ft - vh * 0.5));
        const hidden = range(ep, 0.3, 0.55) * (1 - range(y, top(paper) - vh * 0.8, top(paper) - vh * 0.3));
        // Where the gap between GET and PINNED is, so the pin can stand in it.
        const gr = footGap.getBoundingClientRect();
        const wr = footWord.getBoundingClientRect();
        const anchor = {
          x: ((gr.left + gr.width / 2) / window.innerWidth) * 2 - 1,
          y: 1 - ((gr.top + gr.height / 2) / vh) * 2,
          w: gr.width / vh,
          h: (gr.height || wr.height) / vh,
        };
        // In the hero the objects sit behind the wordmark, slightly out of focus, and sharpen as you scroll on.
        const blur = 5 * (1 - range(stage, 0.4, 0.9));
        if (Math.abs(blur - lastBlur) > 0.05) {
          lastBlur = blur;
          canvas.style.filter = blur > 0.1 ? `blur(${blur.toFixed(2)}px)` : '';
        }
        scene.update({ anchor, stage, scroll: y / max, velocity, paper: landed, hidden, ink: tone === 'flood' && y > hero.offsetHeight * 0.6 ? 1 : 0 });
      }

      if (useCursor && ptr.seen) {
        ptr.cx = lerp(ptr.cx, ptr.x, 0.2);
        ptr.cy = lerp(ptr.cy, ptr.y, 0.2);
        cursor.style.transform = `translate3d(${ptr.cx}px, ${ptr.cy}px, 0)`;
        cursor.classList.add('show');
      }
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);

    // In-page anchor links go through Lenis so they glide too.
    const onClick = (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      const target = root.querySelector(a.getAttribute('href'));
      if (!target) return;
      e.preventDefault();
      if (lenis) lenis.scrollTo(target, { offset: -40 }); else target.scrollIntoView();
    };
    root.addEventListener('click', onClick);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      window.removeEventListener('resize', placeOrigin);
      window.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerover', onOver);
      track.removeEventListener('pointermove', onTilt);
      track.removeEventListener('pointerout', onTiltOut);
      root.removeEventListener('click', onClick);
      lenis?.destroy();
      scene?.destroy();
    };
  }, []);

  const post = user ? '/rooms' : '/login?next=%2Frooms';
  const words = STATEMENT.split(' ');

  return (
    <div className="landing" ref={rootRef} data-tone="flood">
      <canvas className="lp-canvas" ref={canvasRef} aria-hidden="true" />
      <div className="lp-progress" aria-hidden="true"><span /></div>
      <div className="lp-cursor" aria-hidden="true" />

      <header className="lp-top">
        <Link to="/welcome" className="lp-brand"><span className="brand-mark" aria-hidden="true" />Peer</Link>
        <nav aria-label="Main">
          <Link className="lp-pill" to="/rooms">Rooms</Link>
          <Link className="lp-pill" to="/review">Review</Link>
          <Link className="lp-pill hide-sm" to="/news">News</Link>
          <Link className="lp-pill solid" to={post}>{user ? 'Open Peer' : 'Sign in'}</Link>
        </nav>
      </header>

      <section className="lp-hero" data-tone="flood">
        <h1 className="lp-word" aria-label="Peer">
          {WORD.map(([ch, speed], i) => <span key={i} aria-hidden="true" data-speed={speed}>{ch}</span>)}
        </h1>
        <p className="lp-tagline">The line-by-line standard<br />for resume feedback</p>
        <div className="lp-typed" aria-hidden="true">
          <span className="lp-typed-who"><span className="dot" />Reviewer · Staff engineer</span>
          <span className="lp-typed-line"><span className="lp-typed-text">{COMMENTS[0]}</span><span className="caret" /></span>
        </div>
        <div className="lp-hero-foot">
          <div className="lp-row">
            <Link className="lp-pill big solid" to={post}>Post your resume</Link>
            <a className="lp-pill big" href="#what">How it works</a>
          </div>
          <span className="lp-arrow" aria-hidden="true"><Icon name="arrow-down" size={30} /></span>
        </div>
      </section>

      <section className="lp-reel" data-tone="flood" aria-label="A resume being reviewed">
        <div className="lp-reel-sticky">
          <div className="lp-reel-frame">
            <div className="lp-reel-doc">
              <div className="rd-head"><b>Ada Lovelace</b><span>Backend engineer · Bengaluru</span></div>
              <div className="rd-sec">Experience</div>
              <div className="rd-line">Worked on the payments API and other services<i className="rpin"><em>Which services? What changed?</em></i></div>
              <div className="rd-line ghost short" />
              <div className="rd-line">Led a team to improve performance<i className="rpin"><em>How many people? By how much?</em></i></div>
              <div className="rd-line ghost mid" />
              <div className="rd-sec">Projects</div>
              <div className="rd-line">Built a chat app with friends<i className="rpin"><em>Link it. Who used it?</em></i></div>
              <div className="rd-line ghost short" />
              <div className="rd-sec">Skills</div>
              <div className="rd-line">Java, Python, teamwork, hard working<i className="rpin"><em>Drop the soft skills here.</em></i></div>
            </div>
            <p className="lp-reel-cap">Every comment sits on the line it’s about.</p>
          </div>
        </div>
      </section>

      <section className="lp-statement-sec" id="what" data-tone="flood">
        <p className="lp-big-statement">
          {words.map((w, i) => <span key={i} className="w">{w} </span>)}
        </p>
      </section>

      <section className="lp-why" data-tone="dark">
        <div className="lp-why-sticky">
          <h2 className="lp-giant">Why<br />Peer?</h2>
        </div>
        <div className="lp-why-list">
          <p className="lp-why-intro lp-reveal">Most resume feedback is a vibe. A friend skims it, says it’s fine, and you still don’t hear back. Peer makes feedback specific enough to act on.</p>
          {WHY.map((w) => (
            <article key={w.t} className="lp-why-item lp-reveal">
              <h3>{w.t}</h3>
              <p>{w.d}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="lp-gallery" data-tone="dark" aria-label="What Peer looks like">
        <div className="lp-gallery-sticky">
          <div className="lp-track">
            <div className="lp-card lp-card-title">
              <h2 className="lp-giant">What<br />you get</h2>
              <p>Everything here is a real part of Peer.</p>
            </div>
            <Cell name="Pins"><MockPins /></Cell>
            <Cell name="Versions"><MockVersions /></Cell>
            <Cell name="Scorecard"><MockScore /></Cell>
            <Cell name="Review queue"><MockQueue /></Cell>
            <Cell name="Outcomes"><MockOutcome /></Cell>
            <Cell name="Live hours"><MockLive /></Cell>
          </div>
        </div>
      </section>

      <section className="lp-enter" data-tone="dark" aria-label="Peer reviewed">
        <div className="lp-enter-stage">
          <div className="lp-enter-lines" aria-hidden="true">
            <span>Feedback that says</span>
            <span className="hot">“looks good”</span>
            <span>helps nobody.</span>
          </div>
          <p className="lp-enter-word">
            <span>Peer&nbsp;rev</span><span className="stem">i</span><span>ewed</span>
          </p>
          <div className="lp-enter-white" aria-hidden="true" />
        </div>
      </section>

      <section className="lp-paper" data-tone="paper">
        <div className="lp-paper-inner">
          <p className="lp-statement lp-reveal">
            You <Link to={post}>post a resume</Link> or pitch deck, and people who’ve hired for the role
            drop pins on the exact lines that need work. Fix them, post v2, and see what changed. When it
            lands you an interview, your reviewers hear about it. Find a <Link to="/rooms">room</Link> for
            your field, or help someone in the <Link to="/review">review queue</Link>.
          </p>
          <div className="lp-row lp-reveal">
            <Link className="lp-pill big solid" to={post}>Post your resume</Link>
            <Link className="lp-pill big" to="/review">Review someone</Link>
          </div>
        </div>
      </section>

      <footer className="lp-footer" data-tone="dark">
        <h2 className="lp-footer-word"><span>Get</span><span className="gap" aria-hidden="true" /><span>pinned</span></h2>
        <Link className="lp-footer-cta" to={post}>Post your resume <Icon name="arrow-right" size={20} /></Link>
        <div className="lp-footer-bar">
          <span className="lp-small">Peer.<br />Feedback that points.</span>
          <nav aria-label="Footer">
            <Link className="lp-pill tile" to="/rooms">Rooms <Icon name="arrow-up-right" size={14} /></Link>
            <Link className="lp-pill tile" to="/review">Review <Icon name="arrow-up-right" size={14} /></Link>
            <Link className="lp-pill tile" to="/news">News <Icon name="arrow-up-right" size={14} /></Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function Cell({ name, children }) {
  return (
    <div className="lp-card">
      <div className="lp-card-body">{children}</div>
      <div className="lp-card-label"><b>{name}</b><span className="brand-mark" aria-hidden="true" /></div>
    </div>
  );
}

/* Small mock-ups of Peer's own screens, drawn in CSS. */

function MockPins() {
  return (
    <div className="mock-doc">
      <b>Ada Lovelace</b>
      <i>Software engineer</i>
      <span className="ln" /><span className="ln short" />
      <span className="ln hl"><em className="mpin">1</em></span>
      <span className="ln" /><span className="ln mid" />
      <span className="ln hl"><em className="mpin">2</em></span>
      <div className="mock-bubble">“Improved performance” by how much? Give the number.</div>
    </div>
  );
}

function MockVersions() {
  return (
    <div className="mock-diff">
      <div><small>v1</small><p className="del">Worked on the payments API</p></div>
      <div><small>v2</small><p className="add">Cut payment API p95 from 900 ms to 180 ms</p></div>
      <div className="mock-chips"><span className="ok">3 fixed</span><span>1 open</span></div>
    </div>
  );
}

function MockScore() {
  const rows = [['Impact', 82], ['Clarity', 64], ['Format', 90], ['Fit for role', 71]];
  return (
    <div className="mock-score">
      {rows.map(([k, v]) => (
        <div key={k}><span>{k}</span><span className="mbar"><span style={{ width: `${v}%` }} /></span><b>{v}</b></div>
      ))}
    </div>
  );
}

function MockQueue() {
  return (
    <div className="mock-list">
      <div><b>Backend engineer resume</b><span>0 reviews · Reviews others</span></div>
      <div><b>Seed pitch deck</b><span>1 review</span></div>
      <div><b>Product designer resume</b><span>2 reviews</span></div>
    </div>
  );
}

function MockOutcome() {
  return (
    <div className="mock-note">
      <span className="dot" />
      <p>Your review helped Ada get an interview at Stripe. <b>+10 karma</b></p>
      <div className="mock-level"><span>Helper</span><span className="on">Expert</span><span>Mentor</span></div>
    </div>
  );
}

function MockLive() {
  return (
    <div className="mock-live">
      <span className="live"><i />Live now</span>
      <b>Friday resume roast</b>
      <span>Weekly · 60 min · 14 going</span>
      <span className="mock-join">Join</span>
    </div>
  );
}
