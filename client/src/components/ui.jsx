import { Link } from 'react-router-dom';
import { colorFor } from '../lib.js';
import { levelOf } from '../levels.js';

export function Avatar({ user, size = 24 }) {
  const name = user?.name || user?.author_name || '?';
  const id = user?.id || user?.user_id || name;
  const initials = name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return (
    <span className="avatar" title={name} aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.max(11, size * 0.42), background: colorFor(id) }}>
      {initials}
    </span>
  );
}

export function VoteButton({ voted, count, onClick, disabled, small }) {
  return (
    <button
      type="button"
      className={`vote ${voted ? 'voted' : ''} ${small ? 'small' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={voted}
      aria-label={`${voted ? 'Remove upvote' : 'Upvote'} (${count})`}
      title={disabled ? 'Sign in to upvote' : undefined}
    >
      <svg viewBox="0 0 16 16" width={small ? 12 : 14} height={small ? 12 : 14} aria-hidden="true">
        <path d="M8 3l5 6H9.5v4h-3V9H3z" fill="currentColor" />
      </svg>
      <span>{count}</span>
    </button>
  );
}

// One stroke icon set (1.75px, round caps) instead of unicode arrows.
const ICON_PATHS = {
  'arrow-left': 'M10 3L5 8l5 5M5 8h8',
  'arrow-up-right': 'M5 11l6-6M6 5h5v5',
  'arrow-right': 'M3 8h10M9 4l4 4-4 4',
  'arrow-down': 'M8 3v10M4 9l4 4 4-4',
  plus: 'M8 3v10M3 8h10',
  'chevron-down': 'M4 6l4 4 4-4',
  'chevron-up': 'M4 10l4-4 4 4',
  'chevron-left': 'M10 4L6 8l4 4',
  'chevron-right': 'M6 4l4 4-4 4',
  bookmark: 'M4.5 2.5h7v11L8 10.5l-3.5 3z',
  'bookmark-filled': 'M4.5 2.5h7v11L8 10.5l-3.5 3z',
  message: 'M2.5 3.5h11v7.5H7L4 13.5V11H2.5z',
  link: 'M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1',
  share: 'M8 2.5v8M5 5.5l3-3 3 3M3.5 9v4h9V9',
  bell: 'M4 11.5V7a4 4 0 018 0v4.5l1 1H3zM6.5 14a1.5 1.5 0 003 0',
  check: 'M3.5 8.5l3 3 6-7',
  calendar: 'M3 4.5h10v9H3zM3 7.5h10M5.5 2.5v3M10.5 2.5v3',
};
const FILLED = new Set(['bookmark-filled']);
export function Icon({ name, size = 14 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON_PATHS[name]} fill={FILLED.has(name) ? 'currentColor' : 'none'} />
    </svg>
  );
}

export function Spinner() {
  return <span className="spinner" role="status" aria-label="Loading" />;
}

// Level badge for helpers and up (newbies show nothing, to keep threads quiet).
export function LevelBadge({ reputation, always }) {
  const l = levelOf(reputation || 0);
  if (l.id === 'newbie' && !always) return null;
  return <span className={`badge level-${l.id}`} title={`${reputation || 0} karma`}>{l.label}</span>;
}

export const PROVIDER_LABEL = { linkedin: 'LinkedIn', google: 'Google', github: 'GitHub' };
export const PROVIDER_ORDER = ['google', 'github', 'linkedin'];

// Each provider's own mark, as its brand guidelines ask for on sign-in buttons.
export function ProviderMark({ name }) {
  if (name === 'google') return (
    <svg className="provider-mark" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
    </svg>
  );
  if (name === 'github') return (
    <svg className="provider-mark" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
  return <span className="li-mark" aria-hidden="true">in</span>;
}

// Small "verified with LinkedIn" mark.
export function LinkedInMark() {
  return <span className="li-mark" title="Signed in with LinkedIn" role="img" aria-label="LinkedIn verified">in</span>;
}

export function UserLink({ id, name, children, className }) {
  if (!id) return <b className={className}>{children || name || 'Deleted user'}</b>;
  return <Link to={`/u/${id}`} className={`user-link ${className || ''}`}>{children || name}</Link>;
}

export const ASSET_LABEL = { resume: 'Resume', pitch_deck: 'Pitch deck', landing_page: 'Landing page', linkedin: 'LinkedIn' };
