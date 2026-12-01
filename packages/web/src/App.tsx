import { Link, Outlet } from 'react-router';

import { SiteNav } from '@www/site/nav';

/**
 * Settings holds nothing but notification switches, and game alerts are off on the live site
 * (docs/deployment.md, "Cloud Run env"), where every one of them would be a control that does
 * nothing. A build shows the page only when it is told alerts exist: the test host sets
 * VITE_ALERTS=on, production does not.
 */
export const ALERTS = import.meta.env.VITE_ALERTS === 'on';

export function App() {
  return (
    <div className="shell">
      <SiteNav current="play" name="play.topherhooper">
        {ALERTS && <Link to="/settings">Settings</Link>}
      </SiteNav>
      <Outlet />
    </div>
  );
}
