// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { PollView } from '@www/server/api-types';

const answerPoll = vi.fn();
const lockPoll = vi.fn();
const getPoll = vi.fn();

vi.mock('../api.js', () => ({
  api: {
    answerPoll: (...a: unknown[]) => answerPoll(...a),
    lockPoll: (...a: unknown[]) => lockPoll(...a),
    getPoll: (...a: unknown[]) => getPoll(...a),
    cancelPoll: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

const { PollPage } = await import('./PollPage.js');

const future = (days: number) => ({
  startsAt: new Date(Date.now() + days * 86_400_000).toISOString(),
  endsAt: new Date(Date.now() + days * 86_400_000 + 3 * 3_600_000).toISOString(),
});

const poll = (over: Partial<PollView> = {}): PollView => ({
  id: 'p1',
  title: 'Board games',
  organizerUid: 'u-alice',
  organizerName: 'Alice',
  status: 'open',
  candidates: [
    { id: 'c1', ...future(2) },
    { id: 'c2', ...future(3) },
    { id: 'c3', ...future(4) },
  ],
  deadlineAt: null,
  lockedCandidateId: null,
  me: 'u-bob',
  members: [
    {
      uid: 'u-alice',
      name: 'Alice',
      answeredAt: '2026-10-01T10:00:00Z',
      answers: { c1: 'yes', c2: 'no', c3: 'yes' },
    },
    { uid: 'u-bob', name: 'Bob', answeredAt: null, answers: {} },
    { uid: 'u-carol', name: 'Carol', answeredAt: null, answers: {} },
  ],
  ...over,
});

const renderPage = (view: PollView) =>
  render(
    <MemoryRouter>
      <PollPage initial={view} />
    </MemoryRouter>,
  );

const cells = () => [...document.querySelectorAll('.board-cell')] as HTMLElement[];
const dots = (cell: HTMLElement | undefined) => cell?.querySelectorAll('i').length;
const twoAnswered = (): PollView['members'] => [
  {
    uid: 'u-alice',
    name: 'Alice',
    answeredAt: '2026-10-01T10:00:00Z',
    answers: { c1: 'yes', c2: 'no', c3: 'yes' },
  },
  {
    uid: 'u-bob',
    name: 'Bob',
    answeredAt: '2026-10-01T11:00:00Z',
    answers: { c1: 'yes', c2: 'no', c3: 'yes' },
  },
  { uid: 'u-carol', name: 'Carol', answeredAt: null, answers: {} },
];

describe('PollPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPoll.mockResolvedValue(poll());
  });
  afterEach(cleanup);

  it('is a board: a cell for every time, a dot in it for each friend who can', () => {
    renderPage(poll({ me: 'u-alice' }));
    expect(cells()).toHaveLength(3);
    expect(cells().map(dots)).toEqual([1, 0, 1]);
    expect(screen.getByLabelText('Who is on this poll').children).toHaveLength(3);
  });

  it('a tap says "I can"; what is left untapped is sent as a no', async () => {
    answerPoll.mockResolvedValue(poll());
    renderPage(poll());
    expect(screen.getByRole('button', { name: 'None of these work' })).toBeTruthy();
    fireEvent.click(cells()[0] as HTMLElement);
    fireEvent.click(cells()[2] as HTMLElement);
    // your own dot joins Alice's as you tap
    expect(cells().map(dots)).toEqual([2, 0, 2]);
    await act(async () => {
      screen.getByRole('button', { name: 'I can make these 2' }).click();
    });
    expect(answerPoll).toHaveBeenCalledTimes(1);
    expect(answerPoll).toHaveBeenCalledWith('p1', { answers: { c1: 'yes', c2: 'no', c3: 'yes' } });
  });

  it('a second tap takes it back', () => {
    renderPage(poll());
    fireEvent.click(cells()[1] as HTMLElement);
    expect(screen.getByRole('button', { name: 'I can make this one' })).toBeTruthy();
    fireEvent.click(cells()[1] as HTMLElement);
    expect(screen.getByRole('button', { name: 'None of these work' })).toBeTruthy();
  });

  it('says how many times you can make once confirmed, with a way back to marking', async () => {
    answerPoll.mockResolvedValue(poll({ members: twoAnswered() }));
    renderPage(poll());
    fireEvent.click(cells()[0] as HTMLElement);
    fireEvent.click(cells()[2] as HTMLElement);
    await act(async () => {
      screen.getByRole('button', { name: 'I can make these 2' }).click();
    });
    expect(await screen.findByText(/You can make 2 of 3\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /change answer/i }));
    // marking again starts from what was said
    expect(screen.getByRole('button', { name: 'I can make these 2' })).toBeTruthy();
  });

  it('names exactly the members who have not answered', () => {
    renderPage(poll());
    const waiting = screen.getByRole('heading', { name: 'Waiting on' })
      .parentElement as HTMLElement;
    expect(within(waiting).getByText('Bob')).toBeTruthy();
    expect(within(waiting).getByText('Carol')).toBeTruthy();
    expect(within(waiting).queryByText(/Alice/)).toBeNull();
  });

  it('shows the time most can make, the earlier one on a tie; a tap shows another', () => {
    renderPage(poll({ me: 'u-alice' }));
    // c1 and c3 both have one yes; c1 is earlier
    expect(cells().map((c) => c.classList.contains('is-best'))).toEqual([true, false, false]);
    expect(screen.getByText('Best so far')).toBeTruthy();
    expect(screen.getByText('1 yes')).toBeTruthy();
    fireEvent.click(cells()[1] as HTMLElement);
    expect(screen.getByText('0 yes')).toBeTruthy();
    expect(screen.getByText('No: Alice')).toBeTruthy();
    expect(screen.queryByText('Best so far')).toBeNull();
  });

  it('lights the time everyone can make', () => {
    const all = twoAnswered().map((m) => ({
      ...m,
      answeredAt: '2026-10-01T10:00:00Z',
      answers: { c1: 'no', c2: 'no', c3: 'yes' } as Record<string, 'yes' | 'no'>,
    }));
    renderPage(poll({ me: 'u-alice', members: all }));
    expect(cells().map((c) => c.classList.contains('is-lit'))).toEqual([false, false, true]);
    expect(screen.getByText('Everyone can')).toBeTruthy();
  });

  it('does not call an all-no answer being in', () => {
    renderPage(
      poll({
        me: 'u-alice',
        members: [
          {
            uid: 'u-alice',
            name: 'Alice',
            answeredAt: '2026-10-01T10:00:00Z',
            answers: { c1: 'no', c2: 'no', c3: 'no' },
          },
        ],
      }),
    );
    expect(screen.getByText(/None of these work for you\./)).toBeTruthy();
    expect(screen.queryByText(/Best/)).toBeNull();
  });

  describe('organizer controls', () => {
    it('shows Lock and Cancel to the organizer while open', () => {
      renderPage(poll({ me: 'u-alice' }));
      expect(screen.getAllByRole('button', { name: 'Lock this time' })).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Cancel poll' })).toBeTruthy();
    });

    it('hides them from everyone else', () => {
      renderPage(poll({ me: 'u-bob', members: twoAnswered() }));
      expect(screen.queryByRole('button', { name: 'Lock this time' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Cancel poll' })).toBeNull();
    });

    it('hides them once the poll is locked, and lights the locked time', () => {
      renderPage(poll({ me: 'u-alice', status: 'locked', lockedCandidateId: 'c2' }));
      expect(screen.queryByRole('button', { name: 'Lock this time' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Cancel poll' })).toBeNull();
      expect(screen.getAllByText('Locked')).toHaveLength(1);
      expect(cells().map((c) => c.classList.contains('is-lit'))).toEqual([false, true, false]);
      expect(screen.queryByRole('button', { name: /I can make|None of these work$/ })).toBeNull();
    });

    it('locks the tapped time after a confirm dialog', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      lockPoll.mockResolvedValue(
        poll({ me: 'u-alice', status: 'locked', lockedCandidateId: 'c2' }),
      );
      renderPage(poll({ me: 'u-alice' }));
      fireEvent.click(cells()[1] as HTMLElement);
      await act(async () => {
        screen.getByRole('button', { name: 'Lock this time' }).click();
      });
      expect(lockPoll).toHaveBeenCalledWith('p1', { candidateId: 'c2' });
      await waitFor(() => expect(screen.getAllByText('Locked')).toHaveLength(1));
    });

    it('does not lock when the dialog is dismissed', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      renderPage(poll({ me: 'u-alice' }));
      await act(async () => {
        screen.getByRole('button', { name: 'Lock this time' }).click();
      });
      expect(lockPoll).not.toHaveBeenCalled();
    });
  });
});
