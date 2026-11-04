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

// Small "verified with LinkedIn" mark.
export function LinkedInMark() {
  return <span className="li-mark" title="Signed in with LinkedIn" role="img" aria-label="LinkedIn verified">in</span>;
}

export function UserLink({ id, name, children, className }) {
  if (!id) return <b className={className}>{children || name || 'Deleted user'}</b>;
  return <Link to={`/u/${id}`} className={`user-link ${className || ''}`}>{children || name}</Link>;
}

export const ASSET_LABEL = { resume: 'Resume', pitch_deck: 'Pitch deck', landing_page: 'Landing page', linkedin: 'LinkedIn' };
