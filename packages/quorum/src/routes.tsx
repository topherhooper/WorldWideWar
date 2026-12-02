import { Outlet, type RouteObject } from 'react-router';

import { AccountPage } from '@www/site/account';
import { RequireAuth } from '@www/site/auth';
import { siteUrl } from '@www/site/sites';
import { App } from './App.js';
import { InvitePage } from './invites/InvitePage.js';
import { NewInvite } from './invites/NewInvite.js';
import { CalendarProbe } from './polls/CalendarProbe.js';
import { NewPoll } from './polls/NewPoll.js';
import { PollGate } from './polls/PollGate.js';
import { Polls } from './polls/Polls.js';

export const routes: RouteObject[] = [
  {
    element: <App />,
    children: [
      // The one page a signed-out friend can reach: Q5 shows the poll's title and who
      // asked behind the sign-in button. It handles auth itself. The path is the one poll
      // links have always had, so a link sent while Quorum lived on play still lands here.
      { path: '/p/:id', element: <PollGate /> },
      // An invite is a public page: no sign-in to read it or to answer it.
      { path: '/i/:id', element: <InvitePage /> },
      {
        element: (
          <RequireAuth
            heading={
              <>
                <h1>Quorum</h1>
                <p>Find a time that works.</p>
              </>
            }
          >
            <Outlet />
          </RequireAuth>
        ),
        children: [
          { path: '/', element: <Polls /> },
          { path: '/new', element: <NewPoll /> },
          { path: '/invite', element: <NewInvite /> },
          { path: '/calendar', element: <CalendarProbe /> },
          {
            path: '/account',
            element: (
              <AccountPage>
                {/* Quorum mails only what a guest asks for; the alerts are Play's. */}
                <section className="panel">
                  <h3>Game alerts</h3>
                  <p>
                    Turn, game-over and deadline alerts are for Play.{' '}
                    <a href={`${siteUrl('play')}/account`}>Set them there</a>
                  </p>
                </section>
              </AccountPage>
            ),
          },
        ],
      },
    ],
  },
];
