// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const createPoll = vi.fn();
const pastMembers = vi.fn();

vi.mock('../api.js', () => ({
  api: {
    createPoll: (...a: unknown[]) => createPoll(...a),
    pastMembers: () => pastMembers(),
  },
  ApiError: class ApiError extends Error {},
}));

const { NewPoll } = await import('./NewPoll.js');

const cells = () => [...document.querySelectorAll('.board-cell')] as HTMLElement[];
const name = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText(/board games/i), { target: { value } });
const submit = () => screen.getByRole('button', { name: 'Create poll' });
type Sent = {
  title: string;
  candidates: { startsAt: string; endsAt: string }[];
  deadlineAt: string | null;
  addUids?: string[];
};
const sent = () => createPoll.mock.calls[0]?.[0] as Sent;

describe('NewPoll', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pastMembers.mockResolvedValue([]);
    createPoll.mockResolvedValue({ id: 'p9' });
  });
  afterEach(cleanup);

  const renderForm = () =>
    render(
      <MemoryRouter>
        <NewPoll />
      </MemoryRouter>,
    );

  it('is a board of the next seven days, morning, afternoon and evening, with nothing typed', () => {
    renderForm();
    expect(cells()).toHaveLength(21);
    expect(screen.queryByLabelText(/Date 1/)).toBeNull();
    expect(screen.getByText('Nothing offered yet')).toBeTruthy();
  });

  it('blocks submit with only one time tapped', async () => {
    renderForm();
    name('Games');
    fireEvent.click(cells()[0] as HTMLElement);
    await act(async () => submit().click());
    expect(createPoll).not.toHaveBeenCalled();
    expect(screen.getByText(/at least two times/i)).toBeTruthy();
  });

  it('sends the tapped times as ISO instants, sorted, and nothing about people when none are picked', async () => {
    renderForm();
    name(' Games ');
    // the last evening first, then the first morning
    fireEvent.click(cells()[20] as HTMLElement);
    fireEvent.click(cells()[0] as HTMLElement);
    expect(screen.getByText('2 times offered')).toBeTruthy();
    await act(async () => submit().click());
    expect(createPoll).toHaveBeenCalledTimes(1);
    const req = sent();
    expect(req.title).toBe('Games');
    expect(req.candidates).toHaveLength(2);
    const [first, last] = req.candidates as [Sent['candidates'][0], Sent['candidates'][0]];
    expect(first.startsAt < last.startsAt).toBe(true);
    expect(first.startsAt).toMatch(/Z$/);
    // a morning is 9 to 12, an evening 6 to 10, both tomorrow or later
    expect(new Date(first.startsAt).getHours()).toBe(9);
    expect(Date.parse(first.endsAt) - Date.parse(first.startsAt)).toBe(3 * 3_600_000);
    expect(new Date(last.startsAt).getHours()).toBe(18);
    expect(Date.parse(first.startsAt)).toBeGreaterThan(Date.now());
    expect(req.deadlineAt).toBeNull();
    expect(req.addUids).toBeUndefined();
  });

  it('a row or a day fills in one tap, and clears on the next', async () => {
    renderForm();
    name('Games');
    fireEvent.click(screen.getByRole('button', { name: /^Every evening/ }));
    expect(screen.getByText('7 times offered')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /^All of / })[0] as HTMLElement);
    // the first day's evening was already on: two more
    expect(screen.getByText('9 times offered')).toBeTruthy();
    // a full row clears: the first day keeps its morning and afternoon
    fireEvent.click(screen.getByRole('button', { name: /^Every evening/ }));
    expect(screen.getByText('2 times offered')).toBeTruthy();
  });

  it('keeps what was tapped when the week is turned', async () => {
    renderForm();
    name('Games');
    fireEvent.click(cells()[2] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Later week' }));
    expect(cells().filter((c) => c.getAttribute('aria-pressed') === 'true')).toHaveLength(0);
    fireEvent.click(cells()[2] as HTMLElement);
    await act(async () => submit().click());
    const [a, b] = sent().candidates as [Sent['candidates'][0], Sent['candidates'][0]];
    expect(Date.parse(b.startsAt) - Date.parse(a.startsAt)).toBeGreaterThan(6 * 86_400_000);
  });

  it('offers people from past polls only when there are some, and sends the ticked ones', async () => {
    pastMembers.mockResolvedValue([{ uid: 'u-bob', name: 'Bob' }]);
    renderForm();
    name('Games');
    fireEvent.click(cells()[0] as HTMLElement);
    fireEvent.click(cells()[1] as HTMLElement);
    fireEvent.click(await screen.findByLabelText('Bob'));
    await act(async () => submit().click());
    await waitFor(() => expect(createPoll).toHaveBeenCalled());
    expect(sent().addUids).toEqual(['u-bob']);
  });

  it('hides the people list when there is nobody to add', async () => {
    renderForm();
    await waitFor(() => expect(pastMembers).toHaveBeenCalled());
    expect(screen.queryByText(/past polls/i)).toBeNull();
  });
});
