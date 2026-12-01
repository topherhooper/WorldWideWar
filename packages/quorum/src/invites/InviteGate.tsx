import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import type { InvitePreview, InviteView } from '@www/server/api-types';

import { SignInCard, useAuth, useSignInError } from '@www/site/auth';
import { api, ApiError } from '../api.js';
import { InvitePage } from './InvitePage.js';
import { formatWhen } from './when.js';

const GONE = "This invite was cancelled or doesn't exist.";

/**
 * The page behind an invite link. Signed out, it says who is inviting you to what and when,
 * and asks you to sign in to answer. Signed in, opening it puts you on the guest list.
 */
export function InviteGate() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { error, start } = useSignInError();
  const [preview, setPreview] = useState<InvitePreview | 'gone' | 'unknown' | null>(null);
  const [view, setView] = useState<InviteView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const uid = user?.uid ?? null;
  const signedOut = user === null;

  useEffect(() => {
    if (!signedOut) return;
    let live = true;
    // A plain fetch: apiFetch throws when nobody is signed in, and this route is public.
    fetch(`/api/invites/${encodeURIComponent(id)}/preview`)
      .then(async (res) => {
        if (res.status === 404) return 'gone' as const;
        if (!res.ok) return 'unknown' as const;
        return (await res.json()) as InvitePreview;
      })
      .catch(() => 'unknown' as const)
      .then((result) => live && setPreview(result));
    return () => {
      live = false;
    };
  }, [signedOut, id]);

  useEffect(() => {
    if (uid === null) return;
    let live = true;
    api
      .openInvite(id)
      .then((v) => live && setView(v))
      .catch((err: unknown) => {
        if (!live) return;
        const gone = err instanceof ApiError && (err.status === 404 || err.status === 409);
        setFailure(
          gone ? GONE : err instanceof ApiError ? err.message : 'Could not open this invite.',
        );
      });
    return () => {
      live = false;
    };
  }, [uid, id]);

  if (user === undefined) return <div className="center-card">Loading…</div>;

  if (user === null) {
    if (preview === null) return <div className="center-card">Loading…</div>;
    if (preview === 'gone') return <div className="center-card">{GONE}</div>;
    return (
      <SignInCard error={error} onSignIn={start}>
        {preview === 'unknown' ? (
          <>
            <h1>You're invited</h1>
            <p>Sign in to see it.</p>
          </>
        ) : (
          <>
            <h1>{preview.title}</h1>
            <p>
              {preview.hostName} invited you. {formatWhen(preview.startsAt)}.
            </p>
            <p>Sign in to answer.</p>
          </>
        )}
      </SignInCard>
    );
  }

  if (failure !== null)
    return (
      <main>
        <p className="error">{failure}</p>
      </main>
    );
  if (view === null) return <div className="center-card">Loading…</div>;
  return <InvitePage initial={view} />;
}
