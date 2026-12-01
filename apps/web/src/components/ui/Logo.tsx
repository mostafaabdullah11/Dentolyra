import { Link } from 'react-router';

/** "Dental Clinic" wordmark. Exact product name — no prefix or alternate brand. */
export function Logo({ light = false, to = '/' }: { light?: boolean; to?: string }) {
  return (
    <Link to={to} className={light ? 'logo logo--light' : 'logo'} aria-label="Dental Clinic — home">
      <svg className="logo__mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <rect width="32" height="32" rx="9" fill={light ? '#087E83' : '#153448'} />
        <path
          d="M10.5 8.5c-2.6 0-4 2-4 4.6 0 2.4 1 4 1.7 6 .8 2.4 1 5.4 2.6 5.4 1.8 0 1.6-4.2 3.2-4.2h4c1.6 0 1.4 4.2 3.2 4.2 1.6 0 1.8-3 2.6-5.4.7-2 1.7-3.6 1.7-6 0-2.6-1.4-4.6-4-4.6-2 0-3 1-5.5 1s-3.5-1-5.5-1z"
          fill="#fff"
        />
      </svg>
      <span>Dental Clinic</span>
    </Link>
  );
}
