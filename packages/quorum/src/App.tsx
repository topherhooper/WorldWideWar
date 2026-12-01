import { Outlet } from 'react-router';

import { SiteNav } from '@www/site/nav';

export function App() {
  return (
    <div className="shell">
      <SiteNav current="quorum" name="Quorum" />
      <Outlet />
    </div>
  );
}
