import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';

import { AuthProvider } from '@www/site/auth';
import '@www/site/styles.css';
import { routes } from './routes.js';
import './styles.css';

const router = createBrowserRouter(routes);

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');

// The sign-in wall lives inside the router (see routes.tsx), so a poll link can show a
// signed-out friend what they are signing in for.
createRoot(root).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  </StrictMode>,
);
