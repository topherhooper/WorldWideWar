import { auth } from './auth.js';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(method: string, path: string, body?: unknown): Promise<T> {
  const user = auth.currentUser;
  if (user === null) throw new ApiError(401, 'not signed in');
  const token = await user.getIdToken();

  const res = await fetch(path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (!res.ok) {
    let message = res.statusText;
    try {
      message = ((await res.json()) as { error?: string }).error ?? message;
    } catch {
      // non-JSON error body; keep statusText
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

/** The two calls push.ts needs; every other endpoint lives with the app that uses it. */
export const pushApi = {
  registerPush: (token: string) => apiFetch<{ ok: true }>('POST', '/api/push/register', { token }),
  unregisterPush: (token: string) =>
    apiFetch<{ ok: true }>('POST', '/api/push/unregister', { token }),
};
