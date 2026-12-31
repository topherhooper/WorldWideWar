import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';

import { useAuth } from './auth.js';
import { SITES, hinted, type SiteId } from './sites.js';

/**
 * The top bar every app wears: one menu on the left, and who is signed in on the right. The
 * menu is the family iris and the app's own name, and opens the way to every topherhooper.com
 * site, so a new site costs the bar no room. `children` are the app's own links (Settings on
 * play, say) and sit inside the signed-in pill. The signed-in name is the way to the account
 * page, which every app serves at /account.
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
  const signedIn = user !== null && user !== undefined;
  const menu = useRef<HTMLDetailsElement>(null);

  // A tap anywhere else, or Escape, closes the menu.
  useEffect(() => {
    const close = (event: Event) => {
      const el = menu.current;
      if (el === null || !el.open) return;
      if (
        event instanceof KeyboardEvent ? event.key === 'Escape' : !el.contains(event.target as Node)
      )
        el.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  const sites = SITES.filter((site) => site.hint === undefined || (signedIn && hinted(site.hint)));
  return (
    <header className="topbar">
      <details className="site-menu" ref={menu}>
        <summary>{name}</summary>
        <nav aria-label="topherhooper.com">
          {sites.map((site) => {
            // The few words beside a name are for the eye; the link is called by its name.
            const label = (
              <>
                {site.name}
                {site.what !== '' && <span aria-hidden="true">{site.what}</span>}
              </>
            );
            return site.id === current ? (
              <Link
                key={site.id}
                to="/"
                aria-current="page"
                onClick={() => (menu.current!.open = false)}
              >
                {label}
              </Link>
            ) : (
              <a key={site.id} href={site.url}>
                {label}
              </a>
            );
          })}
        </nav>
      </details>
      {/* The bar also renders for signed-out visitors, on a shared poll link. */}
      {signedIn && (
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
