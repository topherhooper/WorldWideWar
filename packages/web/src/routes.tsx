import { Outlet, type RouteObject } from 'react-router';

import { App } from './App.js';
import { AccountPage } from '@www/site/account';
import { RequireAuth } from '@www/site/auth';
import { Game } from './pages/Game.js';
import { SignInHandoff, SignOutHandoff } from './pages/Handoff.js';
import { Home } from './pages/Home.js';
import { QuorumMoved } from './pages/QuorumMoved.js';
import { Settings } from './pages/Settings.js';

export const routes: RouteObject[] = [
  // Hand-offs for the other topherhooper.com sites (see session.ts). Outside <App /> so a
  // visitor from the front page sees no game header on the way through.
  { path: '/signin', element: <SignInHandoff /> },
  { path: '/signout', element: <SignOutHandoff /> },
  // Quorum's old addresses, forwarded to its own site. No sign-in wall: the poll link is
  // the one page a signed-out friend can open, and that is decided over there now.
  { path: '/p', element: <QuorumMoved /> },
  { path: '/p/*', element: <QuorumMoved /> },
  { path: '/i/*', element: <QuorumMoved /> },
  {
    element: <App />,
    children: [
      {
        element: (
          <RequireAuth
            heading={
              <>
                <h1>Play</h1>
                <p>Games to play with friends.</p>
              </>
            }
          >
            <Outlet />
          </RequireAuth>
        ),
        children: [
          { path: '/', element: <Home /> },
          { path: '/g/:id', element: <Game /> },
          // The alert switches live on the account page. /settings is the address in every
          // alert email's footer, so it shows the same page.
          ...['/account', '/settings'].map((path) => ({
            path,
            element: (
              <AccountPage>
                <Settings />
              </AccountPage>
            ),
          })),
        ],
      },
    ],
  },
];
