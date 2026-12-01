import { Link, Outlet } from 'react-router';

import { SiteNav } from '@www/site/nav';

export function App() {
  return (
    <div className="shell">
      <SiteNav current="play" name="play.topherhooper">
        <Link to="/settings">Settings</Link>
      </SiteNav>
      <Outlet />
    </div>
  );
}
