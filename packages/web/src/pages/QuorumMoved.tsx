import { useEffect } from 'react';
import { useLocation } from 'react-router';

import { siteUrl } from '@www/site/sites';

/** Where an old play.topherhooper.com/p link lands on Quorum's own site. */
export function quorumPath(pathname: string): string {
  if (pathname === '/p' || pathname === '/p/') return '/';
  if (pathname === '/p/new') return '/new';
  if (pathname === '/p/calendar') return '/calendar';
  return pathname; // /p/<id> is the same path there
}

/**
 * Quorum used to be the /p pages of this app. Poll links are in group chats, so they keep
 * working: every /p address forwards to the same poll on quorum.topherhooper.com.
 */
export function QuorumMoved() {
  const { pathname, search } = useLocation();
  const target = siteUrl('quorum') + quorumPath(pathname) + search;
  useEffect(() => {
    window.location.replace(target);
  }, [target]);
  return (
    <div className="center-card">
      <p>
        Quorum has its own address now. <a href={target}>Take me there</a>
      </p>
    </div>
  );
}
