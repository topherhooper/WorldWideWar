import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { useAuth } from './auth.js';
import { SITES, type SiteId } from './sites.js';

/**
 * The top bar every app wears: its own name on the left, the way to every other
 * topherhooper.com site in the middle, and who is signed in on the right. `children` are the
 * app's own links (Settings on play, say) and sit inside the signed-in pill. The name is the
 * way to the account page, which every app serves at /account.
 */
export function SiteNav({
  current,
  name,
  children,
}: {
  current: SiteId;
  name: string;
  children?: ReactNode;
}) {
  const { user, signOut } = useAuth();
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        {name}
      </Link>
      <nav className="site-links" aria-label="topherhooper.com">
        {SITES.map((site) =>
          site.id === current ? (
            <Link key={site.id} to="/" aria-current="page">
              {site.name}
            </Link>
          ) : (
            <a key={site.id} href={site.url}>
              {site.name}
            </a>
          ),
        )}
      </nav>
      {/* The bar also renders for signed-out visitors, on a shared poll link. */}
      {user !== null && user !== undefined && (
        <span className="topbar-user">
          <Link to="/account" className="topbar-name" title="Your account">
            {user.displayName ?? user.email}
          </Link>{' '}
          {children} <button onClick={() => void signOut()}>Sign out</button>
        </span>
      )}
    </header>
  );
}
