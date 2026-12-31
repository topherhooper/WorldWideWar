// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const rename = vi.fn();
const signOut = vi.fn();
let user: { uid: string; displayName: string | null; email: string | null } | null = null;
vi.mock('./auth.js', () => ({ useAuth: () => ({ user, rename, signOut }) }));

const { AccountPage } = await import('./Account.js');
const { SiteNav } = await import('./SiteNav.js');

const show = () =>
  render(
    <MemoryRouter>
      <AccountPage />
    </MemoryRouter>,
  );
const field = () => screen.getByLabelText('What your friends see') as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

describe('the account page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    user = { uid: 'u1', displayName: 'Bob Stone', email: 'bob@test.dev' };
  });
  afterEach(cleanup);

  it('shows who is signed in, with nothing to save until the name changes', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Bob Stone' })).toBeTruthy();
    expect(screen.getByText(/bob@test\.dev/)).toBeTruthy();
    expect(field().value).toBe('Bob Stone');
    expect(saveButton().disabled).toBe(true);
  });

  it('saves a new name, trimmed', async () => {
    rename.mockResolvedValueOnce(undefined);
    show();
    fireEvent.change(field(), { target: { value: '  Bobby ' } });
    await act(async () => {
      saveButton().click();
    });
    expect(rename).toHaveBeenCalledWith('Bobby');
    expect(screen.getByRole('status').textContent).toBe('Saved');
  });

  it('will not save an empty name', () => {
    show();
    fireEvent.change(field(), { target: { value: '   ' } });
    expect(saveButton().disabled).toBe(true);
  });

  it('says so when the name could not be saved', async () => {
    rename.mockRejectedValueOnce(new Error('offline'));
    show();
    fireEvent.change(field(), { target: { value: 'Bobby' } });
    await act(async () => {
      saveButton().click();
    });
    expect(screen.getByText(/could not save your name/i)).toBeTruthy();
  });

  it('signs out', () => {
    show();
    screen.getByRole('button', { name: 'Sign out' }).click();
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe('the top bar', () => {
  afterEach(cleanup);

  it('makes the signed-in name the way to the account page', () => {
    user = { uid: 'u1', displayName: 'Bob Stone', email: 'bob@test.dev' };
    render(
      <MemoryRouter>
        <SiteNav current="quorum" name="Quorum" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Bob Stone' }).getAttribute('href')).toBe('/account');
  });

  it('lists Recipes in the menu only for someone the front page has left word for', () => {
    user = { uid: 'u1', displayName: 'Bob Stone', email: 'bob@test.dev' };
    const bar = (
      <MemoryRouter>
        <SiteNav current="quorum" name="Quorum" />
      </MemoryRouter>
    );
    render(bar);
    expect(screen.getByRole('link', { name: 'Garden' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Recipes' })).toBeNull();
    cleanup();

    document.cookie = 'th_recipes=1';
    render(bar);
    expect(screen.getByRole('link', { name: 'Recipes' }).getAttribute('href')).toBe(
      'https://topherhooper.com/recipes',
    );
    document.cookie = 'th_recipes=; max-age=0';
  });
});
