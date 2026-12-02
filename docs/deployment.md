# Deployment

Everything runs in GCP project **`fluted-citizen-269819`**, region **`us-central1`**.

| Thing          | Where                                                                    |
| -------------- | ------------------------------------------------------------------------ |
| Site           | https://play.topherhooper.com (Firebase Hosting, CDN)                    |
| DNS            | Cloud DNS zone `topherhooper-com`; registrar Squarespace, NS delegated   |
| API            | Cloud Run service `www-api` — reached via the Hosting `/api/**` rewrite  |
| State          | Firestore `(default)`, native mode                                       |
| Images         | Artifact Registry `us-central1-docker.pkg.dev/fluted-citizen-269819/www` |
| Turn deadlines | Cloud Scheduler job `www-tick`, every minute → `POST /internal/tick`     |
| Email          | Resend from `noreply@mail.topherhooper.com`, key in `resend-api-key`     |
| Unsubscribe    | `/unsubscribe` rewrite → Cloud Run, HMAC key `unsubscribe-secret`        |
| Auth           | Firebase Auth, Google sign-in; web app `www-web`                         |

## Pipeline

Push to `main` fires the Cloud Build trigger (`Sample`, us-central1) → `cloudbuild.yaml`:
docker build/push → `gcloud run deploy www-api` → `firebase deploy --only hosting`, with the
vite build of the two sites running beside the image build instead of after it. Hosting is
still published last, once the API it calls is serving.

Two things in that file exist only to make a deploy shorter, and each fails soft. The image's
build stage is pushed as `api:build-cache` and read back by the next build, which skips
`pnpm install` when the lockfile has not changed; with no cache it builds everything. And the
first step cancels older builds of the same trigger still running, since a second push makes
the first one wasted work; that needs `roles/cloudbuild.builds.editor` on the service account
below, and until it is granted the step reports that it could not cancel and the deploy
carries on.

The trigger runs as `cloudbuilder@fluted-citizen-269819.iam.gserviceaccount.com`
(roles: run.admin, artifactregistry.writer, firebasehosting.admin, logging.logWriter,
serviceAccountUser on the compute SA). CI checks stay in GitHub Actions and do not deploy.

Documentation-only pushes do not deploy. The trigger carries an `ignoredFiles` filter; when
every path in a push matches it, Cloud Build never queues a build at all. The globs are the
same ones CI treats as documentation, printed by the classifier so the two cannot drift:

The filter is already applied. To change it, edit the trigger through export/import —
`gcloud builds triggers update github` rejects a partial update with `INVALID_ARGUMENT`,
and passing the flags it does want risks clearing `serviceAccount` or the branch pattern:

```bash
pnpm exec tsx tools/ci/src/main.ts --ignored-files   # source of truth for the globs

gcloud beta builds triggers export Sample \
  --region=us-central1 --project=fluted-citizen-269819 --destination=trigger.yaml
# append, quoting the globs that start with '*' so YAML does not read them as aliases:
#   ignoredFiles:
#   - docs/**
#   - '*.md'
#   - '**/*.md'
#   - .claude/**
gcloud beta builds triggers import \
  --source=trigger.yaml --region=us-central1 --project=fluted-citizen-269819
```

Afterwards confirm `serviceAccount` and `push.branch` survived, because import replaces
the whole definition rather than merging into it:

```bash
gcloud builds triggers describe Sample --region=us-central1 \
  --project=fluted-citizen-269819 --format=yaml
```

One non-documentation file in the push and the whole build runs — the filter is a union
over the push, not a per-file decision, so there is no such thing as a partial deploy. The
filter is on the trigger, so it only ever suppresses the automatic push-to-`main` deploy;
every manual path below bypasses the trigger and therefore deploys whatever ref you name,
documentation or not.

Manual deploy, pinned to a commit — **Actions → Deploy → Run workflow**, or:

```
gh workflow run deploy.yml -f ref=<branch|tag|sha>
```

`ref` defaults to `main`. The workflow (`.github/workflows/deploy.yml`) checks the ref
out, resolves it to a full SHA, tags the image with that SHA, and runs the same
`cloudbuild.yaml` as the trigger. Rolling back is dispatching an older SHA. It needs two
repository variables — `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_DEPLOY_SERVICE_ACCOUNT`
— plus a Workload Identity pool bound to this repo, all of which are created once by
"First-time setup for the deploy workflow" below.

Deploying from a laptop with `gcloud builds submit … COMMIT_SHA=manual-N .` still works,
and is still the wrong thing: the trailing `.` uploads your working tree, uncommitted
edits included, and `manual-N` tags the image with a counter that traces back to no
commit. Reach for it only when Actions itself is down.

### First-time setup for the deploy workflow

**This is already provisioned** — it ran on 2026-08-14 and the two repository variables
are set. What follows is the record of what exists, and the procedure to rebuild it in a
fresh project. Everything is idempotent to re-run except the `create` calls, which fail
with `ALREADY_EXISTS`.

What is in place now:

| Resource            | Value                                                          |
| ------------------- | -------------------------------------------------------------- |
| Federation pool     | `github-pool` (pre-existing — also serves `razzle-dazzle`)     |
| OIDC provider       | `worldwidewar`, conditioned to `topherhooper/WorldWideWar`     |
| Submitting identity | `gha-deploy@fluted-citizen-269819.iam.gserviceaccount.com`     |
| Building identity   | `cloudbuilder@…` — the same SA the push-to-`main` trigger uses |

**The pool is shared, and its providers are not.** `github-pool` already carried a
`github-provider` pinned to `topherhooper/razzle-dazzle`. Adding a sibling provider is
correct; editing that one would silently break the other repository's deploys.

**Do not remove `--gcs-source-staging-dir` from the workflow.** It is the difference
between a working deploy and five identical 403s. Left to itself, `gcloud builds submit`
resolves the default `<project>_cloudbuild` bucket by listing — and `storage.buckets.list`
is a **project-level** permission that cannot be granted on a single bucket. No amount of
bucket-scoped IAM fixes it; the documented workarounds are Project Viewer or Storage
Admin, both of which hand a GitHub-assumable credential broad read over the whole project,
Firestore included. Naming the staging directory skips the resolution step entirely and
keeps `gha-deploy@` scoped to one bucket. This was established the hard way — the error
text blames `serviceusage.services.use`, which is a red herring.

**The flag can also be lost without being removed.** Run 7 failed with that same 403 while
the flag was still sitting in `deploy.yml`, three lines below a `#` comment explaining why
it had to stay. Inside a `run:` block, a comment between backslash-continued lines does not
interrupt the command: bash strips the backslash-newline first, so the `#` lands on the
joined logical line and comments out every flag after it — here the staging directory, the
`COMMIT_SHA` substitution and the `.` source argument all vanished, and gcloud went back to
resolving the default bucket. Annotate a continued command from above the step, never
inside it.

**The role set below is what is provisioned, not a minimized set.** `serviceUsageConsumer`
and `legacyBucketReader` were added while chasing the 403 above and may not be load-bearing
now that the staging directory is explicit. Nobody has tried removing them.

**The workflow file must be on `main` before step 8 works.** GitHub only offers
`workflow_dispatch` for workflows present on the default branch, so a `deploy.yml` that
exists solely on a feature branch is invisible to both the Actions tab and
`gh workflow run`. Merge first, then dispatch.

Run steps 1–7 from bash with an account that can administer IAM on the project.

```bash
# 0. Everything below reads these.
PROJECT=fluted-citizen-269819
REPO=topherhooper/WorldWideWar
POOL=github-pool          # reused; a fresh project would create this
PROVIDER=worldwidewar
SA_NAME=gha-deploy
SA=${SA_NAME}@${PROJECT}.iam.gserviceaccount.com
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
echo "$PROJECT_NUMBER"   # sanity: should print 614936797883

# 1. APIs. sts + iamcredentials are what federation itself runs on.
gcloud services enable \
  iamcredentials.googleapis.com sts.googleapis.com cloudbuild.googleapis.com \
  --project "$PROJECT"

# 2. The identity GitHub will act as. Deliberately not `cloudbuilder@`: that one is the
#    identity a build RUNS as, and this one is the identity that SUBMITS a build. Keeping
#    them separate means a leaked federation binding cannot itself deploy.
gcloud iam service-accounts create "$SA_NAME" \
  --display-name="GitHub Actions deploy" --project "$PROJECT"

# 3. Roles to submit a build and read its logs. Note what is NOT here: no project-wide
#    roles/viewer and no roles/storage.admin. Both are widely recommended for this and
#    both are unnecessary — see the --gcs-source-staging-dir note above.
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:${SA}" --role="roles/cloudbuild.builds.editor" --condition=None
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:${SA}" --role="roles/logging.viewer" --condition=None
# Added while debugging; possibly redundant. See the note above before copying it.
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:${SA}" --role="roles/serviceusage.serviceUsageConsumer" --condition=None

# 4. Bucket access, scoped to the one bucket. objectAdmin uploads the source tarball;
#    legacyBucketReader was added while debugging and may be redundant.
gcloud storage buckets add-iam-policy-binding "gs://${PROJECT}_cloudbuild" \
  --member="serviceAccount:${SA}" --role="roles/storage.objectAdmin"
gcloud storage buckets add-iam-policy-binding "gs://${PROJECT}_cloudbuild" \
  --member="serviceAccount:${SA}" --role="roles/storage.legacyBucketReader"

# 5. Permission to hand the build to the SA it runs as. That SA is `cloudbuilder@`, not
#    the Cloud Build default: this project has no legacy PROJECT_NUMBER@cloudbuild SA,
#    so an unqualified `builds submit` would fall back to the Compute Engine default,
#    which lacks firebasehosting.admin. The workflow passes --service-account to pin it.
gcloud iam service-accounts add-iam-policy-binding \
  "cloudbuilder@${PROJECT}.iam.gserviceaccount.com" \
  --member="serviceAccount:${SA}" --role="roles/iam.serviceAccountUser" \
  --project "$PROJECT"

# 6. The federation pool and its GitHub OIDC provider. The attribute condition is the
#    security boundary — without it, any repository on GitHub could mint tokens for
#    this provider. The pool already existed here, so this create was skipped.
gcloud iam workload-identity-pools create "$POOL" \
  --project="$PROJECT" --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
  --project="$PROJECT" --location=global --workload-identity-pool="$POOL" \
  --display-name="WorldWideWar" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_owner=assertion.repository_owner" \
  --attribute-condition="assertion.repository == '${REPO}'"

# 7. Let this repository — and only this repository — impersonate the SA.
gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --project="$PROJECT" --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${REPO}"

# 8. Repository variables. Variables, not secrets — a provider resource name and an SA
#    email are identifiers, and keeping them out of secrets keeps "GitHub holds no
#    repository secrets" true.
gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --repo "$REPO" \
  --body "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"
gh variable set GCP_DEPLOY_SERVICE_ACCOUNT --repo "$REPO" --body "$SA"
gh variable list --repo "$REPO"
```

Then dispatch a real deploy and watch it:

```bash
gh workflow run deploy.yml --repo topherhooper/WorldWideWar -f ref=main
gh run watch --repo topherhooper/WorldWideWar
```

Failures worth recognising on the first run:

| Symptom                                                                 | Cause                                                                                           |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `Workflow does not have 'workflow_dispatch' trigger` / not listed       | `deploy.yml` is not on `main` yet                                                               |
| `Permission denied on resource ... workloadIdentityPools`               | Step 7's binding missing, or the repo name in it is wrong                                       |
| `unable to impersonate`, `IAM_PERMISSION_DENIED` at the auth step       | Attribute condition in step 6 does not match `$REPO`                                            |
| Auth passes, `builds submit` 403s                                       | Step 3, 4 or 5 skipped                                                                          |
| The same 403 with steps 3-5 done and the staging flag still in the file | A `#` comment inside the continued `run:` command silently swallowed `--gcs-source-staging-dir` |
| `builds submit` rejects `--service-account`                             | The build config must set `logging: CLOUD_LOGGING_ONLY`; `cloudbuild.yaml` already does         |
| Build runs, `firebase deploy` fails on permissions                      | The Cloud Build SA lacks `firebasehosting.admin` — grant on the build SA, not on `$SA`          |

## Secrets

Two secrets: the Resend API key, and the key that signs unsubscribe links.

```bash
# bash, not PowerShell — PS 5.1 piping prepends a UTF-16 BOM, which once shipped
# a poisoned Authorization header and crashed the service at boot.
printf 'the-real-key' | gcloud secrets versions add resend-api-key --data-file=- --project fluted-citizen-269819

# UNSUBSCRIBE_SECRET — any high-entropy string; only this service ever verifies it.
gcloud secrets create unsubscribe-secret --project fluted-citizen-269819
openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add unsubscribe-secret --data-file=- --project fluted-citizen-269819
```

`main.ts` falls back to `LogMailer` only when `RESEND_API_KEY` is **empty or unset**.
A non-empty but wrong key (the `placeholder` this project shipped with for a while) is
not a fallback — every send is attempted and fails, silently from the caller's side,
visible only as `[mail] resend error: API key is invalid` in the Cloud Run logs.
Note also that Cloud Run resolves secrets at container start, so a new secret version
does nothing until the next deploy.
`UNSUBSCRIBE_SECRET` degrades the same way, to a per-process random key: links stay
valid for the life of one instance, which is fine locally and wrong in production.
**Rotating it invalidates every unsubscribe link already sitting in players' inboxes**,
so rotate only if the key leaks.
The `VITE_FIREBASE_*` values in `packages/web/.env.production` are public identifiers,
not secrets — the browser key ships in the bundle to every visitor by design. It is
additionally restricted (API key `29962844-…`) to `identitytoolkit.googleapis.com` +
`securetoken.googleapis.com`, and to the referrers listed under "Sign-in origins"
below, so it is useless for any other API or origin. Nothing else needs configuring:
Cloud Run gets the secret via `--set-secrets`, CI uses only emulators, and GitHub holds
no repository secrets.

### Sign-in origins

Every origin the app is served from has to be listed in **three independent places**, or
Google sign-in fails. They are enforced by different systems and none implies the
others, so adding a hosting domain and stopping there is the standing trap — it is what
broke `play.topherhooper.com` on 2026-08-13.

A **fourth** thing has to be right, and it is not an origin at all: the client ID _and
secret_ Firebase Auth stores for the Google provider. It is listed here because the three
origin probes below all pass while it is broken, which is exactly how it cost a day on
2026-08-25 — a green checklist on a site nobody could sign in to.

| Place                             | Enforced by      | Failure if missing                                                  |
| --------------------------------- | ---------------- | ------------------------------------------------------------------- |
| API key `29962844-…` referrers    | API Keys         | `auth/requests-from-referer-<origin>-are-blocked` (403)             |
| Firebase Auth `authorizedDomains` | Identity Toolkit | `auth/unauthorized-domain`                                          |
| OAuth client redirect URIs        | Google OAuth     | `Error 400: redirect_uri_mismatch`                                  |
| Google provider ID + secret       | Identity Toolkit | `auth/invalid-credential`, wrapping a 401 from `oauth2/v1/userinfo` |

The third only applies to whichever origin `VITE_FIREBASE_AUTH_DOMAIN` names, since that
is the domain whose `/__/auth/handler` Google redirects back to. Point it at the domain
the site is actually served from: a cross-origin `authDomain` still works for
`signInWithPopup`, but browser third-party-storage partitioning breaks the
`signInWithRedirect` fallback that `auth.tsx` uses on mobile and behind popup blockers —
sign-in then fails only on phones, which desktop testing never reveals. Hosting serves
the real `/__/auth/handler` on every domain attached to the project, and `firebase.json`'s
catch-all rewrite does not shadow the reserved `/__/` namespace, so no rewrite is needed.

The first two also hold `topherhooper.com` (the front page signs in with a pop-up, see
"Shared sign-in"). All three currently hold `play.topherhooper.com` and `test.topherhooper.com` alongside the
`web.app`/`firebaseapp.com` defaults. To add another origin:

```bash
# 1. API key referrers. This flag REPLACES the list, so restate every origin — and
#    restate --api-target too, or the API restriction is dropped and the key widens
#    to every enabled API in the project.
gcloud services api-keys update projects/614936797883/locations/global/keys/29962844-cd3c-4761-9395-6e4a6d612afe \
  --project fluted-citizen-269819 \
  --allowed-referrers="https://play.topherhooper.com/*,https://fluted-citizen-269819.web.app/*,https://fluted-citizen-269819.firebaseapp.com/*" \
  --api-target=service=identitytoolkit.googleapis.com \
  --api-target=service=securetoken.googleapis.com

# 2. Firebase Auth authorized domains — also a full replacement, bare hostnames.
curl -X PATCH \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "x-goog-user-project: fluted-citizen-269819" \
  -H "Content-Type: application/json" \
  --data '{"authorizedDomains":["localhost","fluted-citizen-269819.firebaseapp.com","fluted-citizen-269819.web.app","play.topherhooper.com"]}' \
  "https://identitytoolkit.googleapis.com/admin/v2/projects/fluted-citizen-269819/config?updateMask=authorizedDomains"
```

Step 3 is console-only — there is no gcloud surface for a non-IAP OAuth client. Add
`https://<origin>/__/auth/handler` under **Authorized redirect URIs** on client
`614936797883-c24n36s0orbm3s0ff6pgu1lt725imip7`:

```
https://console.cloud.google.com/apis/credentials/oauthclient/614936797883-c24n36s0orbm3s0ff6pgu1lt725imip7.apps.googleusercontent.com?project=fluted-citizen-269819
```

Verify all four without a browser. Each probe isolates one layer, and each takes a few
minutes to propagate after a change — an immediate retest looks like failure.

```bash
# 1 + 2. The call the SDK makes first, so it reproduces the referrer block on its own.
# Blocked origin → API_KEY_HTTP_REFERRER_BLOCKED. Allowed → a sessionId.
curl -s -X POST -H "Referer: https://play.topherhooper.com/" -H "Content-Type: application/json" \
  --data '{"identifier":"probe@example.com","continueUri":"https://play.topherhooper.com/"}' \
  "https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=AIzaSyDsG81Moo9f3vgnYiWfdZDHT7QrBFuL0Sc"

# 3. Unregistered redirect URIs come back as redirect_uri_mismatch; registered ones
#    reach the sign-in page. Check an origin you did NOT register too — if that also
#    passes, the probe is broken, not the config. A DELETED client answers this same
#    call with "Error 401: deleted_client", which is worth knowing because Google
#    auto-deletes OAuth clients inactive for 5 months and mails a 30-day warning first.
curl -s -L "https://accounts.google.com/o/oauth2/v2/auth\
?client_id=614936797883-c24n36s0orbm3s0ff6pgu1lt725imip7.apps.googleusercontent.com\
&response_type=code&scope=email\
&redirect_uri=https://play.topherhooper.com/__/auth/handler" | grep -c redirect_uri_mismatch

# 4. Whether the Google provider is enabled at all. A deliberately bogus token is enough:
#    INVALID_IDP_RESPONSE means enabled and parsing normally, so the fault is the secret;
#    OPERATION_NOT_ALLOWED means the provider itself is off. This does NOT test the
#    secret — nothing outside the project can, see below.
#
#    The key is read from .env.production rather than written out again. It is a public
#    browser identifier, not a secret, but GitGuardian flags every newly added Google API
#    key literal in a diff regardless — a fourth copy fails CI. Copies already in history
#    (probe 1 above, .env.production itself) do not re-trigger it.
K=$(sed -n 's/^VITE_FIREBASE_API_KEY=//p' packages/web/.env.production)
curl -s -X POST -H "Referer: https://play.topherhooper.com/" -H "Content-Type: application/json" \
  --data '{"postBody":"id_token=bogus.token.value&providerId=google.com","requestUri":"https://play.topherhooper.com","returnSecureToken":true,"returnIdpCredential":true}' \
  "https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=$K"
```

#### The fourth layer: the Google provider's client secret

`signInWithPopup` hands Google's authorization code to Identity Toolkit, which exchanges
it for tokens using the client ID **and secret** stored under **Firebase Console → Auth →
Sign-in method → Google → Web SDK configuration**. A wrong secret makes that exchange
return no access token, Identity Toolkit then calls `oauth2/v1/userinfo` with nothing in
hand, and the browser sees a 400 on `accounts:signInWithIdp` whose body reads:

```
Failed to fetch resource from https://www.googleapis.com/oauth2/v1/userinfo,
http status: 401 ... "Expected OAuth 2 access token, login cookie or other valid
authentication credential" (auth/invalid-credential)
```

Read that error correctly: it is Google talking to Google. Nothing about it is reachable
from the browser, from `gcloud`, or from any probe above — the secret is the one part of
the sign-in path with no external observable. When the three origin probes pass and
sign-in still fails, **this is the answer**, and the fix is to paste a fresh secret from
the Cloud Console client into that Firebase field.

Two traps make a rotation silently half-complete:

- **Google shows a client secret exactly once**, at creation. Clicking _Add secret_
  without copying it in that moment leaves nothing to paste, and the Firebase side is
  unchanged. Confirm the save by navigating away and reopening the panel.
- **Adding a secret does not replace the old one.** A client holds several, and Firebase
  keeps its own copy. Deleting an old secret while Firebase still holds it breaks a
  working site with no deploy and no code change — which is how this one broke.

Nothing here needs a rebuild or deploy. Identity Toolkit reads the provider config live,
so a corrected secret takes effect within seconds.

Finally, when debugging: **test in a private window**. Firebase persists auth state in
IndexedDB per origin, so failed attempts accumulate and a fixed backend can still fail in
the window you were debugging in. `Cross-Origin-Opener-Policy policy would block the
window.closed call` in the console is unrelated noise from the popup poller — it is not
the failure, and chasing it wastes time.

### Shared sign-in

One Google sign-in covers every topherhooper.com site. Firebase Auth keeps its session per
origin, so on its own a sign-in at `play.` means nothing to the front page or garden. The
bridge is a Firebase session cookie, `__session`, scoped to the parent domain
(`SESSION_COOKIE_DOMAIN=topherhooper.com`, set by `cloudbuild.yaml` and removed on test
revisions), plus a readable `th_session=1` hint so pages know to look without asking the
server on every visit. The routes are in `packages/server/src/session.ts`:

| Route                     | Does                                                             |
| ------------------------- | ---------------------------------------------------------------- |
| `POST /api/session`       | fresh ID token → session cookie (14 days)                        |
| `DELETE /api/session`     | clears both cookies                                              |
| `GET /api/session/me`     | `{ name, email }` of whoever the cookie names, or 401            |
| `POST /api/session/token` | a custom token, so a sibling site's Firebase client signs in too |

`play.` sets the cookie whenever a signed-in player lacks it. The front page
(`topherhooper_website`) signs in on its own page: Google's pop-up through the Firebase SDK
with `authDomain: play.topherhooper.com`, then `POST /api/session` through a Hosting rewrite of
`/api/session` and `/api/session/**` to `www-api`. It keeps no Firebase session of its own;
the cookie is the session. That is why `topherhooper.com` is in the first two rows of
"Sign-in origins" above, and not the third: the OAuth redirect still lands on `play.`.
Any sibling site joins the same way (the cookie is first-party there, and `__session` is the
only cookie Hosting forwards to Cloud Run).

Signing out anywhere signs out everywhere. `DELETE /api/session` leaves `th_session=0`
behind instead of removing the hint, and a site that still holds its own Firebase sign-in
drops it on the next load when it sees `0`. A missing hint could not say that: it also
describes a player who simply has not shared a session yet.

`/signin?return=<url>` and `/signout?return=<url>` on `play.` are the fallback for a browser
that will not open the pop-up; `return` must be an https topherhooper.com URL. They render
outside the game's layout and name the domain, not the game. The first version sent every
front-page sign-in through them, and Topher's verdict was that a visitor to the front page
should not be routed through World Wide War to sign in.

`createCustomToken` signs through IAM, so the runtime account — the default compute account,
since the deploy names none — needs `iam.serviceAccounts.signBlob` on itself, granted once:

```bash
gcloud iam service-accounts add-iam-policy-binding \
  614936797883-compute@developer.gserviceaccount.com \
  --member=serviceAccount:614936797883-compute@developer.gserviceaccount.com \
  --role=roles/iam.serviceAccountTokenCreator --project fluted-citizen-269819
```

Without it `/api/session/token` fails with a 500 naming `signBlob`, and the other sites simply
stay signed out; `play.` itself is unaffected.

### Quorum's own site

Quorum is its own app at `quorum.topherhooper.com`: `packages/quorum`, built and deployed
beside play by the same `cloudbuild.yaml` step, and served by a second Hosting site,
`topherhooper-quorum`, listed in `firebase.json`. It shares the server (`/api/**` is rewritten
to `www-api` on both sites), the accounts and the sign-in. What the two apps have in common
in the browser is `packages/site`: sign-in, the API door, the top bar with the links between
sites, and the look.

Until 2026-12-01 Quorum was the `/p` pages of play. Poll links live in group chats, so play
still answers every `/p` address and forwards it (`packages/web/src/pages/QuorumMoved.tsx`);
`/p/<id>` is the same path on the new site. Mail and push built by the server still say
`BASE_URL/p/<id>` and reach the poll through that forward.

Sign-in on Quorum uses play's sign-in domain (`authDomain` stays `play.topherhooper.com`, see
`packages/quorum/.env.production`). So `quorum.topherhooper.com` needs the first two rows of
"Sign-in origins" and not the third, exactly like the front page. A browser that cannot open
the pop-up, or one that tries before those two rows are added, is sent to
`play.topherhooper.com/signin?return=…` and comes back signed in through the shared cookie
(`VITE_SIGNIN_HANDOFF`, `packages/site/src/auth.tsx`).

**`firebase deploy --only hosting` now deploys both sites, and fails if the second does not
exist.** The one-time setup, in this order, before the first production deploy that carries
`packages/quorum`:

```bash
# 1. The Hosting site.
npx firebase-tools hosting:sites:create topherhooper-quorum --project fluted-citizen-269819

# 2. The custom domain: the same call the test host used, against this site. It answers
#    with the DNS records to add to the Cloud DNS zone `topherhooper-com` (see "DNS").
curl -X POST \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "x-goog-user-project: fluted-citizen-269819" \
  -H "Content-Type: application/json" --data '{}' \
  "https://firebasehosting.googleapis.com/v1beta1/projects/fluted-citizen-269819/sites/topherhooper-quorum/customDomains?customDomainId=quorum.topherhooper.com"

# 3. Sign-in origins, rows 1 and 2, with quorum.topherhooper.com appended to the live
#    lists. Both calls replace the whole list: read it first.
```

The test host still serves play only. A test build of play forwards `/p` to the live Quorum
unless `VITE_QUORUM_URL` says otherwise (`packages/site/src/sites.ts`).

### The test host

`test.topherhooper.com` serves a web build against a tagged, zero-traffic Cloud Run revision,
so a change can be tried on real phones without relighting the mothballed site. It is not a
throwaway: every scheduler phase tests on it. Push was first proven here on 2026-10-01, on an
iPhone and an Android phone.

- **The Hosting site is `fluted-citizen-269819-test`, not `www-test`.** Firebase rejects
  `www-test` as `Invalid name` because site IDs are global, and the console's Add site dialog
  fails silently on it, leaving a dashboard URL that renders an empty shell for a site that
  does not exist — its spinner never clears and Add custom domain never enables Continue.
  `GET .../v1beta1/projects/<project>/sites` says what really exists.
- **The custom domain** is added with the Hosting REST API when the console will not do it:
  `POST .../sites/<id>/customDomains?customDomainId=test.topherhooper.com` with a `{}` body,
  and a `X-Goog-User-Project` header, since the call needs a quota project. A `GET` on the
  same resource lists the DNS records it wants.
- **DNS**, in the `topherhooper-com` zone: a CNAME `test` → `fluted-citizen-269819-test.web.app.`
  and a TXT `_acme-challenge.test` holding the value the domain resource reports. A temporary
  certificate serves for a few hours first, the same "Not Secure" window as `play`.
- **Sign-in** needs the host in all three places above, built with
  `VITE_FIREBASE_AUTH_DOMAIN=test.topherhooper.com`. Push also needs the API key's targets to
  include `firebaseinstallations.googleapis.com` and `fcmregistrations.googleapis.com`.
  Saving a key can stop on a "Potential breakage due to active usage" dialog that lists other
  APIs seen in use and asks for the word `UPDATE`; adding targets cannot narrow anything, and
  a console save that appears to succeed but reloads to the old values means that dialog was
  dismissed unseen.
- **Deploying** is one dispatch, keyless, from GitHub Actions:
  `gh workflow run deploy-test-host.yml --repo topherhooper/WorldWideWar -f ref=<branch>`,
  or Actions → Deploy test host → Run workflow. It uses the same federation identity as
  `deploy.yml` (`gha-deploy@` submits, `cloudbuilder@` builds), so it needed no new IAM and
  no stored key. A cloud sandbox has no Google credentials at all, by design; a session
  that wants something on the test host dispatches this workflow rather than holding a key.
- **Server:** `cloudbuild.preview.yaml` makes a revision tagged `preview` that takes no
  traffic. Production keeps its 100%.
- **Web:** the same build then runs `firebase deploy --config firebase.preview.json`,
  which selects the right site but **drops `"tag": "preview"` from the Cloud Run
  rewrites** (firebase-tools 15.26.0 builds a run rewrite from `serviceId` and `region`
  only; its `pinTag` is an experiment that mints its own tag). `/api/**` would then
  silently reach the _live_ revision. So the build's last command,
  `tools/ci/src/hosting-retag.ts`, republishes the live version with the tag through the
  REST API — `POST .../versions` with the config, `:populateFiles` with the path-to-hash
  map of the version just deployed, `PATCH` it to `FINALIZED`, then
  `POST .../channels/live/releases?versionName=…` — and reads the live release back,
  failing the build if a run rewrite is untagged. It was a manual repair until 2026-10-01.
  An unauthenticated `POST https://test.topherhooper.com/api/push/test` answering 401
  rather than 404 is still a useful spot check, but only while the live revision predates
  the routes under test.
- **Smoke test:** the build's last step, `pnpm test:smoke`, runs
  `packages/server/src/smoke/two-accounts.smoke.ts` against the test host: two users create,
  preview, join, answer and lock one poll through Hosting and the tagged revision, against
  real Firestore. It is phase 2's done-when, which needs two Google accounts by hand. Google
  sign-in cannot be scripted, so the users are `smoke-organizer` and `smoke-friend`, signed in
  with Firebase custom tokens that the build mints and trades at Identity Toolkit with the web
  app's API key, sending the test host as `Referer` because the key is referrer-restricted.
  Each run leaves one cancelled `[smoke]` poll, visible only to those two users. Minting needs
  `iam.serviceAccounts.signBlob` on the build's own account, granted once:

  ```bash
  gcloud iam service-accounts add-iam-policy-binding \
    cloudbuilder@fluted-citizen-269819.iam.gserviceaccount.com \
    --member=serviceAccount:cloudbuilder@fluted-citizen-269819.iam.gserviceaccount.com \
    --role=roles/iam.serviceAccountTokenCreator --project fluted-citizen-269819
  ```

  Without it the step fails in `createCustomToken` with a signBlob permission error, after the
  deploy itself has finished. To run the suite locally against the emulators, start the built
  server inside `firebase emulators:exec --only firestore,auth --project demo-www` and run
  `SMOKE_ORIGIN=http://localhost:3001 SMOKE_PROJECT=demo-www pnpm test:smoke` beside it.

## DNS

`topherhooper.com` is registered at Squarespace but its nameservers are delegated to
the Cloud DNS zone `topherhooper-com` in this project, so records are managed with
`gcloud dns record-sets` rather than a registrar web panel.

| Record                       | Purpose                                 |
| ---------------------------- | --------------------------------------- |
| `play` CNAME → `…web.app`    | Firebase Hosting custom domain          |
| `resend._domainkey.mail` TXT | Resend DKIM signing key                 |
| `send.mail` TXT + MX         | SPF and the SES return path Resend uses |
| `_dmarc` TXT                 | DMARC `p=none`, monitor only            |

Two traps worth remembering. Resend displays record names relative to the **root**
domain (`resend._domainkey.mail`), not to the subdomain being verified — reading them
the other way produces `…mail.mail.topherhooper.com` and fails with no useful error.
And `play` holds a CNAME, so nothing else can ever live at that exact name; a CNAME
must be the only record at its label.

## Cloud Run env

`GCP_PROJECT`, `BASE_URL=https://play.topherhooper.com`,
`TICK_SERVICE_ACCOUNT=www-tick@…`, `SESSION_COOKIE_DOMAIN=topherhooper.com`, `TICK_AUDIENCE=<run URL>` (set once out-of-band —
the URL only exists after the first deploy; `--update-env-vars` in the pipeline merges
and will not clobber it), `RESEND_API_KEY` and `UNSUBSCRIBE_SECRET` from Secret Manager.
Min 0 / max 1 instance — one instance is deliberate; Firestore transactions guard
correctness anyway.

**Phone notifications were removed on 2026-12-02; alerts go by email only.** Topher asked
for them gone the day alerts came back. The service worker, the FCM client, the
`/api/push/*` routes and `PUSH_TRANSPORT` are deleted, and Play unregisters the old worker on
load. Anything below or elsewhere in this file about push, FCM or `PUSH_TRANSPORT` describes
what used to be. Device tokens already stored on user documents (`pushTokens`) are left in
place and unread.

**Game alerts are on again since 2026-12-02, for players who turn them on.** The paragraph
below is how they stood while off, kept for the reasons. `cloudbuild.yaml` now sets
`GAME_ALERTS=on` and `ALERTS_DEFAULT=off`: the last makes every switch
read off for a player who has never set one (`defaultPrefs` in `packages/server/src/notify.ts`),
so nobody is mailed unasked. The switches are on the account page on Play (`/account`, and
`/settings` for links in old mail). A player who changed any switch before the pause has all
three stored, so the ones they left on are on again.

**Game alerts are off; mail a person asked for is on.** The two were one switch until
2026-12-01. `MAIL_FROM` is set, so the server has a real mailer, and the one thing that uses
it today is the Quorum invite confirmation (`packages/server/src/invites.ts`). Turn,
game-over and reminder notices go through `notify()`, which mails through a second mailer
that is the log unless `GAME_ALERTS=on`, and pushes only when `PUSH_TRANSPORT=fcm`; the
pipeline removes both on every deploy. The alerts were turned off on 2026-11-25 because
Topher found them annoying, and so that relighting the site did not mail every deadline
missed during the pause in one burst. The comment beside `--remove-env-vars` in
`cloudbuild.yaml` says how to turn them back on. The test host (`cloudbuild.preview.yaml`)
still pushes, and inherits `MAIL_FROM`, so an invite answered there sends real mail.

## Cost

The billing account carries a $15 budget (`low cost - 15`). A GCP budget is an alert and
not a cap — crossing it shuts nothing off. What actually spends, and the ~$9/month
baseline that predates this project entirely, is in [cost.md](cost.md).

Two things there bear on this runbook: `cloudbuild.yaml` deliberately sets no
`machineType`, because naming one forfeits Cloud Build's 2,500 free build-minutes a
month; and Artifact Registry has no cleanup policy yet, so every `api:$COMMIT_SHA` ever
pushed is still stored.

## Mothball and relight

Putting the site to sleep without losing anything, and waking it back up. Read
[cost.md](cost.md) first if the reason is money: **this section saves about $0.40/month.**
The site is already nearly free — the ~$9/month the account actually spends predates the
game and lives outside this project, and hunting it is a separate job
(`tasks/find-the-baseline-spend.md`). Mothballing is worth doing because a site whose
deadlines never fire should not look alive, not because it is where the money is.

What survives a mothball: Firestore and every game in it, the Cloud Run service and its
out-of-band `TICK_AUDIENCE`, the custom domain and its certificate, the DNS zone, both
secrets. Nothing is deleted, so relight is this list backwards rather than a re-provision.

### Mothball

Run these in order. The trigger goes down before the card goes up, because a push to `main`
in between would redeploy the live site over it.

**1. Pause the tick.** This is the switch that actually stops the game: no tick, no turn
deadlines, no mail, and no traffic to Cloud Run at all.

```bash
gcloud scheduler jobs pause www-tick \
  --location=us-central1 --project=fluted-citizen-269819
gcloud scheduler jobs describe www-tick --location=us-central1 \
  --project=fluted-citizen-269819 --format='value(state)'   # expect: PAUSED
```

**2. Disable the deploy trigger.** Same export/import dance as the `ignoredFiles` filter
above, and for the same reason — `triggers update github` rejects a partial update.
The enabled definition is committed as **`cloudbuild.trigger.yaml`**, because import
replaces the whole definition and relight needs the original back — re-deriving it by hand
from a disabled trigger is how `serviceAccount` or the branch pattern gets lost. It is in
`.prettierignore` so it stays byte-identical to what `export` emits, which is what makes
the drift check below an exact `diff` rather than a judgement call.

```bash
# These are `gcloud beta`. On a machine that has never used the beta surface, gcloud
# stops to install the component first — and `--quiet` does NOT answer that prompt, so
# a non-interactive shell hangs or fails there rather than on anything to do with builds.
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

# Confirm the committed copy still matches the live trigger before relying on it.
gcloud beta builds triggers export Sample \
  --region=us-central1 --project=fluted-citizen-269819 --destination=/tmp/trigger.yaml
diff cloudbuild.trigger.yaml /tmp/trigger.yaml   # expect: no output. Any output means the
                                                 # trigger drifted from the repo — reconcile
                                                 # first, or relight restores a stale one.

cp cloudbuild.trigger.yaml /tmp/trigger-disabled.yaml
printf 'disabled: true\n' >> /tmp/trigger-disabled.yaml

gcloud beta builds triggers import \
  --source=/tmp/trigger-disabled.yaml --region=us-central1 --project=fluted-citizen-269819

gcloud builds triggers describe Sample --region=us-central1 \
  --project=fluted-citizen-269819 --format=yaml   # expect: disabled: true
```

Check `serviceAccount` and `push.branch` in that output too. Import replaces the whole
definition, so a field dropped from `trigger.yaml` is a field deleted from the trigger.

**3. Export Firestore, then delete the bucket it went to.** The export is the insurance
policy for everything below it; the bucket is temporary so the backup itself adds $0/month
rather than a lingering storage line.

```bash
BUCKET=gs://www-export-$(date +%Y%m%d)
gcloud storage buckets create "$BUCKET" \
  --location=us-central1 --project=fluted-citizen-269819
gcloud firestore export "$BUCKET/firestore" --project=fluted-citizen-269819

# Export is asynchronous. Wait for done: true before copying anything.
gcloud firestore operations list --project=fluted-citizen-269819 \
  --format='value(done,name)'

gcloud storage cp -r "$BUCKET/firestore" ./firestore-export   # keep this off the repo
gcloud storage rm -r "$BUCKET"
gcloud storage ls --project=fluted-citizen-269819              # expect: no www-export-* bucket
```

If the export fails on permissions, it is the Firestore service agent
(`service-<PROJECT_NUMBER>@gcp-sa-firestore.iam.gserviceaccount.com`) that needs write
access to the bucket, not your own account — the export runs as the service, not as you.

**4. Put a cleanup policy on Artifact Registry.** The only line that grows on its own,
whether the site is up or down. The policy and the reasoning behind `keepCount: 5` are in
[cost.md](cost.md); run it with `--dry-run` first.

**5. Deploy the paused card.** `firebase.paused.json` is a second Hosting config whose
`public` is the `paused/` directory — one self-contained HTML file, no script tag, no
bundle, no sign-in. It lives outside `packages/web/dist` on purpose: `pnpm build` empties
that directory, so a card kept there would vanish on the next ordinary build.

```bash
pnpm install                      # only the firebase CLI is needed; no build step
pnpm exec firebase deploy --only hosting \
  --project fluted-citizen-269819 --config firebase.paused.json --non-interactive

curl -sS https://play.topherhooper.com | grep -q 'Paused' && echo 'card is up'
```

**On a host with no node**, which is the usual case for the machine that happens to be in
front of you, run that block in a container instead. Note that `firebase-tools` cannot
borrow the `gcloud auth login` user credentials — inside a container it authenticates by
Application Default Credentials, which is a separate login:

```bash
gcloud auth application-default login          # once; writes application_default_credentials.json

podman run --rm -v "$PWD:/work:z" \
  -v "$HOME/.config/gcloud/application_default_credentials.json:/adc.json:ro,z" \
  -e GOOGLE_APPLICATION_CREDENTIALS=/adc.json \
  -e GOOGLE_CLOUD_PROJECT=fluted-citizen-269819 \
  -w /work docker.io/library/node:22 \
  bash -lc 'corepack enable && pnpm install --frozen-lockfile && \
    pnpm exec firebase deploy --only hosting --project fluted-citizen-269819 \
      --config firebase.paused.json --non-interactive'
```

Relight needs none of this — it deploys through Actions, not from a laptop.

This touches Hosting and nothing else — no image build, no Cloud Run revision. The config
keeps exactly one rewrite from the live one, `/unsubscribe` → Cloud Run: unsubscribe links
sit in inboxes long after the pause, their traffic rounds to zero, and a compliance link
that 404s is worse than a service that sleeps. Everything else, `/api/**` included, falls
through to the card. The `Cache-Control: no-cache` header exists for relight — without it
a browser can keep serving the card for an hour after the real site is back.

**Cloud Run stays up.** It is already at `min-instances=0`, so with the tick paused it
costs $0 while idle. Deleting it would save nothing and would cost the relight path: the
service URL changes on recreate and `TICK_AUDIENCE` was set out-of-band (see "Cloud Run
env"), so a deleted service comes back with a tick that cannot authenticate.

### Relight

Backwards, and the tick goes last. Relight deploys through GitHub Actions rather than
locally, so unlike the mothball it needs no node, no pnpm and no container — but it does
need a `gh` token carrying the `workflow` scope, which the default web login does not
grant:

```bash
gh api -i user 2>&1 | grep -i '^x-oauth-scopes'   # must list: workflow
gh auth refresh -h github.com -s workflow          # if it does not
```

```bash
# 1. Ship the real site again. This rebuilds and overwrites the card, using the
#    default firebase.json — the paused config is only ever passed explicitly.
#    The trigger is still disabled at this point, which is fine: workflow_dispatch
#    bypasses the trigger entirely and deploys the ref you name.
gh workflow run deploy.yml -f ref=main
gh run watch --repo topherhooper/WorldWideWar   # ~5 min. Wait for it.

# Only meaningful once that run is green — dispatch returns immediately, so checking
# straight after the dispatch always still sees the card and means nothing.
curl -sS https://play.topherhooper.com | grep -q 'Paused' && echo 'STILL PAUSED -- stop here'
```

```bash
# 2. Re-enable the trigger by importing the committed definition, which has no
#    `disabled` line in it. Nothing needs editing and nothing depends on a file left
#    in somebody's home directory.
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
gcloud beta builds triggers import \
  --source=cloudbuild.trigger.yaml \
  --region=us-central1 --project=fluted-citizen-269819

gcloud builds triggers describe Sample --region=us-central1 \
  --project=fluted-citizen-269819 --format=yaml \
  | grep -E 'disabled|serviceAccount|branch|ignoredFiles'
# expect: NO disabled line, serviceAccount cloudbuilder@, branch ^main$, 4 ignoredFiles
```

```bash
# 3. Resume the tick, last, once the site actually serves.
gcloud scheduler jobs resume www-tick \
  --location=us-central1 --project=fluted-citizen-269819
gcloud scheduler jobs describe www-tick --location=us-central1 \
  --project=fluted-citizen-269819 --format='value(state)'   # expect: ENABLED
```

**Every deadline missed during the pause fires on the first tick after it.** `runTick`
resolves every active game whose `deadlineAt` has passed (`packages/server/src/tick.ts`),
and a month of pause leaves every one of them past due — so the first sweep resolves them
all at once, on whatever orders were submitted before the pause, and mails the reports. The
engine is pure and the state is in Firestore, so nothing is lost or corrupted by this; it is
just abrupt for anyone who was mid-game. If that matters, push `deadlineAt` forward on the
active games before resuming rather than after.

**What relight does not restore, because mothball did not remove it:** the Artifact
Registry cleanup policy stays enforcing (it is an improvement, not part of the pause), the
Firestore export in `~/backups/` stays where it is, and the Cloud Run service was never
touched. Nothing needs re-provisioning.

## Gotchas learned the hard way

- **A green production deploy can serve nothing new.** The test host deploys with
  `--no-traffic`, and the first such deploy pins production traffic to the revision that was
  live at the time. After that, `gcloud run deploy www-api` makes a revision, routes 0% to it
  and exits 0. Found at relight on 2026-11-25: production had been pinned to `www-api-00048`
  since the test host first deployed on 2026-10-01, through every later deploy, and nobody
  saw it because the site was mothballed. The pipeline now runs
  `gcloud run services update-traffic www-api --to-latest` after the deploy (`route-traffic`
  in `cloudbuild.yaml`). To see what is really serving:
  `gcloud run services describe www-api --region us-central1 --format='yaml(status.traffic)'`.

- **`/healthz` 404s publicly**: Google's frontend reserves `/healthz` on `run.app`
  domains and answers before the app. The route works locally and for port probes;
  don't chase 404s on it in prod.
- **Secrets from Windows**: see the BOM note above.
- **A new custom domain shows "Not Secure" for a few hours.** DNS starts resolving to
  Firebase the moment the CNAME lands, but the managed certificate is issued later —
  `play.topherhooper.com` pointed at Hosting from 2026-08-13T00:47Z and its cert only
  became valid at 08:43Z. In that window the domain serves a certificate that does not
  match, and browsers say "Not Secure". Nothing to fix; it clears itself. Check state
  rather than guessing — wait for `CERT_ACTIVE` and `DOMAIN_ACTIVE`:

  ```bash
  curl -s -H "Authorization: Bearer $(gcloud auth print-access-token)" \
    -H "x-goog-user-project: fluted-citizen-269819" \
    "https://firebasehosting.googleapis.com/v1beta1/sites/fluted-citizen-269819/domains"
  ```

  This is also why `_BASE_URL` in `cloudbuild.yaml` is overridable — mail sent during
  that window would otherwise carry links browsers refuse to open.

- **Firestore forbids nested arrays**, so `stateJson`/`mapJson` are canonical-JSON
  strings, with queryable fields (`turn`, `status`, `deadlineAt`) mirrored top-level.
- The **combat seed never leaves the server** and is distinct from the map seed —
  `GeneratedMap` embeds its own seed and ships to clients.

## Local dev

`pnpm dev:server` (Firestore + Auth emulators, API on :3001) and `pnpm dev:web`
(Vite on :5173, proxies `/api`). Needs Java for the emulators. `pnpm test:server`
runs the integration suite under `firebase emulators:exec`.
