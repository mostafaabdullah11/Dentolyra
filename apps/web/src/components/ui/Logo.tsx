import { Link } from 'react-router';

/** "Dental Clinic" wordmark. Exact product name — no prefix or alternate brand. */
export function Logo({ to = '/', subtitle }: { to?: string; subtitle?: string }) {
  return (
    <Link to={to} className="logo">
      <svg className="logo__mark" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        <rect width="36" height="36" rx="11" fill="#087E83" />
        <path
          d="M12.2 9.5c-2.9 0-4.5 2.3-4.5 5.2 0 2.7 1.1 4.5 1.9 6.8.9 2.7 1.1 6.1 2.9 6.1 2 0 1.8-4.7 3.6-4.7h3.8c1.8 0 1.6 4.7 3.6 4.7 1.8 0 2-3.4 2.9-6.1.8-2.3 1.9-4.1 1.9-6.8 0-2.9-1.6-5.2-4.5-5.2-2.3 0-3.4 1.1-5.8 1.1s-3.5-1.1-5.8-1.1z"
          fill="#fff"
        />
      </svg>
      <span className="logo__text">
        <span className="logo__name">Dental Clinic</span>
        {subtitle && <span className="logo__sub">{subtitle}</span>}
        <span className="visually-hidden"> home page</span>
      </span>
    </Link>
  );
}
