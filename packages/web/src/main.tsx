import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';

import { AuthProvider } from '@www/site/auth';
import { routes } from './routes.js';
import '@www/site/styles.css';
import './styles.css';

const router = createBrowserRouter(routes);

// Phone notifications were removed on 2026-12-02. The worker that showed them is gone;
// this takes it off any phone that still has it.
if ('serviceWorker' in navigator) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((all) => all.forEach((r) => void r.unregister()))
    .catch(() => undefined);
}

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');

// The sign-in wall lives inside the router now (see routes.tsx), so the poll link can show
// a signed-out friend what they are signing in for.
createRoot(root).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  </StrictMode>,
);
