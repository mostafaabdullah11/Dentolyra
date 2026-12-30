import { Link } from 'react-router';

/** Tooth mark of the clinic: two leaves that meet as a molar. */
export function LogoMark({ className = 'logo__mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 50 50" aria-hidden="true" focusable="false">
      <path className="logo__leaf" d="M3 15C3 5 11 1 18 4c10 5 10 10 21 9C23 20 16 7 12 14s13 7 14 20c-3-4-5-7-7-6-4 1 0 18-6 18-5 0-10-23-10-31Z" />
      <path className="logo__leaf logo__leaf--light" d="M27 6C38-1 48 5 47 16c0 7-5 30-11 30-7 0 0-17-13-23-4-2-9-4-9-7 0-6 18 11 27-4-8 1-10-3-14-6Z" />
    </svg>
  );
}

/** Shared Dentolyra wordmark, linked to the current workspace home. */
export function Logo({ to = '/', subtitle, markOnly = false }: { to?: string; subtitle?: string; markOnly?: boolean }) {
  return (
    <Link to={to} className="logo">
      <img className="logo__mark" src="/favicon.svg" width={44} height={44} alt="" />
      <span className={markOnly ? 'visually-hidden' : 'logo__text'}>
        <span className="logo__name">Dentolyra</span>
        {subtitle && <span className="logo__sub">{subtitle}</span>}
        <span className="visually-hidden"> home page</span>
      </span>
    </Link>
  );
}
