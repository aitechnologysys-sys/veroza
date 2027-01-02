/**
 * @jest-environment @happy-dom/jest-environment
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockFetch = jest.fn();
const mockOpenModal = jest.fn();
const mockCopy = jest.fn();
const openLena = async () => fireEvent.click(await screen.findByText('Lena Park'));
const mockUser = { isSuperAdmin: true };
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({ useUser: () => mockUser }));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({ useModals: () => ({ openModal: mockOpenModal }) }));
jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));

import { InfluencersComponent } from '@gitroom/frontend/components/admin/influencers.component';
import { InfluencerForm } from '@gitroom/frontend/components/admin/influencer.form';
import Page, { metadata } from '@gitroom/frontend/app/(app)/(site)/admin/influencers/page';

const lena = {
  id: 'inf_1', name: 'Lena Park', code: 'LENA', percent: 10, firstRewardAt: 5, rewardEvery: 10, active: true,
  trial: 2, waiting: 3, counted: 7, freeMonths: 1, freeMonthsWaiting: 0, yearLimitReached: false, toNextFreeMonth: 8,
};
const tomas = { ...lena, id: 'inf_2', name: 'Tomás Rivera', code: 'TOMAS', counted: 5, freeMonthsWaiting: 1, toNextFreeMonth: 10 };
const customer = (id: string, status: string, extra: object = {}) => ({
  id, name: `Customer ${id}`, tier: 'PRO', period: 'MONTHLY', status, countedAt: null, countsOn: null, closedReason: null, ...extra,
});
const lenaDetails = {
  ...lena,
  customers: [
    customer('1', 'waiting', { countsOn: '2027-03-28T10:00:00Z' }),
    customer('2', 'counted', { countedAt: '2027-03-14T10:00:00Z' }),
    customer('3', 'trial'),
    customer('4', 'closed', { closedReason: 'cancelled', tier: null, period: null }),
    customer('5', 'trial', { name: null }),
    customer('6', 'trial'),
  ],
  rewards: [
    { step: 1, amount: 2154, currency: 'usd', givenAt: '2027-03-14T10:00:00Z' },
    { step: 2, amount: null, currency: null, givenAt: null },
  ],
};

let responses: Record<string, unknown>;
beforeEach(() => {
  jest.clearAllMocks();
  mockUser.isSuperAdmin = true;
  responses = {
    '/admin/influencers': { influencers: [lena, tomas], lateChecks: 0, lateSince: null },
    '/admin/influencers/inf_1': lenaDetails,
    '/admin/influencers/inf_2': { ...tomas, customers: [], rewards: [] },
    '/public/founding-seats': { state: 'open', total: 100, left: 83, percents: { MONTHLY: 20, YEARLY: 45 } },
  };
  mockFetch.mockImplementation(async (url: string) => ({ ok: url in responses, status: 500, json: async () => responses[url] }));
});

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const wrap = (element: JSX.Element) => render(<SWRConfig value={{ provider: () => new Map() }}>{element}</SWRConfig>);

describe('influencer page', () => {
  it('is served at /admin/influencers', async () => {
    wrap(await Page());
    expect(await screen.findByRole('heading', { name: 'Influencers' })).toBeTruthy();
    expect(metadata.title).toBe('Postaryx Admin Influencers');
  });

  it('puts free months to give first, then the closest, and codes that are off last', async () => {
    const row = (id: string, more: object) => ({ ...lena, id, name: id, ...more });
    responses['/admin/influencers'] = {
      influencers: [
        row('far', {}),
        row('off', { active: false, toNextFreeMonth: 1 }),
        row('close', { toNextFreeMonth: 1 }),
        row('to give', { freeMonthsWaiting: 1, toNextFreeMonth: 10 }),
      ],
      lateChecks: 0,
      lateSince: null,
    };
    wrap(<InfluencersComponent />);
    const names = within(await screen.findByRole('table')).getAllByRole('button').map((button) => button.textContent);
    expect(names).toEqual(['to give', 'close', 'far', 'off']);
  });

  it('lists every influencer and opens the first one', async () => {
    wrap(<InfluencersComponent />);
    const table = await screen.findByRole('table');
    expect(within(table).getByText('8 more to next free month')).toBeTruthy();
    expect(within(table).getByText('1 free month waiting to be given')).toBeTruthy();
    expect(screen.getByText(/12 paying customers counted, 6 waiting out their 30 days, 4 in trial/)).toBeTruthy();

    await openLena();
    const panel = await screen.findByRole('region', { name: 'Lena Park' });
    expect(within(panel).getByRole('meter').getAttribute('aria-valuenow')).toBe('7');
    expect(within(panel).getByText('7 of 15')).toBeTruthy();
    expect(within(panel).getByText('Counts on 28 Mar 2027')).toBeTruthy();
    expect(within(panel).getByText('Counted 14 Mar 2027')).toBeTruthy();
    expect(within(panel).getByText('Ended early, not counted')).toBeTruthy();
    expect(within(panel).getByText('Deleted workspace')).toBeTruthy();
    expect(within(panel).getByText('$21.54 credit, 14 Mar 2027')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows all customers on request and copies the invite link', async () => {
    wrap(<InfluencersComponent />);
    await openLena();
    fireEvent.click(await screen.findByText('Show all 6 customers'));
    expect(screen.getByText('Customer 6')).toBeTruthy();
    fireEvent.click(screen.getByText('Copy link'));
    expect(mockCopy).toHaveBeenCalledWith(`${window.location.origin}/auth?invite=LENA`);
  });

  it('opens another influencer from the table, with help when nobody used the code', async () => {
    wrap(<InfluencersComponent />);
    fireEvent.click(await screen.findByText('Tomás Rivera'));
    expect(await screen.findByText(/Nobody has used this code yet/)).toBeTruthy();
    expect(screen.getByText(/The first one comes at 5 counted customers/)).toBeTruthy();
    expect(screen.getByText(/once they're paying for a plan/)).toBeTruthy();
  });

  it('says when a code is off and when the yearly limit is reached', async () => {
    responses['/admin/influencers'] = {
      influencers: [{ ...lena, active: false }, { ...tomas, yearLimitReached: true }], lateChecks: 0, lateSince: null,
    };
    responses['/admin/influencers/inf_1'] = { ...lenaDetails, yearLimitReached: true, freeMonthsWaiting: 2 };
    wrap(<InfluencersComponent />);
    expect(await screen.findByText('Code is off')).toBeTruthy();
    expect(screen.getByText('Yearly limit reached, the rest is given in January')).toBeTruthy();
    await openLena();
    expect(await screen.findByText(/They reached 12 free months this year/)).toBeTruthy();
  });

  it('warns when the daily check is late', async () => {
    responses['/admin/influencers'] = { influencers: [lena], lateChecks: 1, lateSince: '2027-03-10T10:00:00Z' };
    wrap(<InfluencersComponent />);
    expect((await screen.findByRole('alert')).textContent).toContain('1 customer not checked since 10 Mar 2027');
  });

  it('explains the first step when there are no influencers', async () => {
    responses['/admin/influencers'] = { influencers: [], lateChecks: 0, lateSince: null };
    wrap(<InfluencersComponent />);
    expect(await screen.findByText('Add your first influencer')).toBeTruthy();
    press('Add influencer');
    expect(mockOpenModal.mock.calls[0][0].title).toBe('Add influencer');
  });

  it('offers to try again when loading fails', async () => {
    delete responses['/admin/influencers/inf_1'];
    wrap(<InfluencersComponent />);
    await openLena();
    expect((await screen.findByRole('alert')).textContent).toContain("couldn't load this influencer");
    responses['/admin/influencers/inf_1'] = lenaDetails;
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByRole('region', { name: 'Lena Park' })).toBeTruthy();
  });

  it('offers to try again when the whole list fails', async () => {
    delete responses['/admin/influencers'];
    wrap(<InfluencersComponent />);
    expect((await screen.findByRole('alert')).textContent).toContain("couldn't load the influencers");
    responses['/admin/influencers'] = { influencers: [lena], lateChecks: 0, lateSince: null };
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('is closed to everyone but a super admin', () => {
    mockUser.isSuperAdmin = false;
    wrap(<InfluencersComponent />);
    expect(screen.getByText('You do not have access to this page.')).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('reloads the list and opens the saved influencer', async () => {
    wrap(<InfluencersComponent />);
    await openLena();
    fireEvent.click(await screen.findByText('Edit'));
    const modal = mockOpenModal.mock.calls[0][0];
    expect(modal.title).toBe('Edit Lena Park');
    responses['/admin/influencers/inf_1'] = { saved: true, id: 'inf_2' };
    const close = jest.fn();
    wrap(modal.children(close));
    press('Save changes');
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(await screen.findByRole('region', { name: 'Tomás Rivera' })).toBeTruthy();
  });
});

describe('saving from the page', () => {
  it('refreshes the open panel after an edit of the same influencer', async () => {
    wrap(<InfluencersComponent />);
    await openLena();
    fireEvent.click(await screen.findByText('Edit'));
    const modal = mockOpenModal.mock.calls[0][0];
    responses['/admin/influencers/inf_1'] = { ...lenaDetails, saved: true, id: 'inf_1', percent: 15 };
    await act(async () => {
      modal.children(jest.fn()).props.onSaved('inf_1');
    });
    expect(await screen.findByText(/15% off. Free at 5, then every 10/)).toBeTruthy();
  });

  it('opens the empty form from the list', async () => {
    wrap(<InfluencersComponent />);
    await screen.findByRole('table');
    press('Add influencer');
    expect(mockOpenModal.mock.calls[0][0].title).toBe('Add influencer');
  });

  it('brings the panel into view on a narrow screen', async () => {
    const scrolled = jest.fn();
    Element.prototype.scrollIntoView = scrolled;
    jest.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    wrap(<InfluencersComponent />);
    fireEvent.click(await screen.findByText('Tomás Rivera'));
    expect(scrolled).toHaveBeenCalled();
    jest.restoreAllMocks();
  });
});

describe('influencer form', () => {
  const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const sent = () => {
    const [url, options] = mockFetch.mock.calls.filter(([, init]) => init).at(-1)!;
    return { url, method: options.method, body: JSON.parse(options.body) };
  };
  const open = (influencer?: typeof lena) => {
    const close = jest.fn();
    const onSaved = jest.fn();
    wrap(<InfluencerForm influencer={influencer} close={close} onSaved={onSaved} />);
    return { close, onSaved };
  };
  const fillNew = () => {
    type(/Account email/, 'lena@example.com');
    type(/^Name/, 'Lena Park');
    type(/^Code/, 'LENA');
  };

  it('adds an influencer with the usual numbers filled in', async () => {
    responses['/admin/influencers'] = { saved: true, id: 'inf_1' };
    const { close, onSaved } = open();
    fillNew();
    press('Add influencer');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('inf_1'));
    expect(close).toHaveBeenCalled();
    expect(sent()).toEqual({
      url: '/admin/influencers',
      method: 'POST',
      body: { email: 'lena@example.com', code: 'LENA', name: 'Lena Park', percent: 10, firstRewardAt: 5, rewardEvery: 10 },
    });
  });

  it.each([
    [{ reason: 'code_taken', takenBy: 'Tomás Rivera' }, 'LENA already belongs to Tomás Rivera'],
    [{ reason: 'no_account' }, "lena@example.com doesn't own a Postaryx workspace"],
    [{ reason: 'already_influencer' }, 'lena@example.com already has a code'],
    [{ reason: 'invalid_code' }, 'Use 3 to 20 letters and numbers'],
    [{ reason: 'not_found' }, 'no longer exists'],
    [{ reason: 'other' }, "couldn't save this"],
  ])('explains %j and keeps the form open', async (result, text) => {
    responses['/admin/influencers'] = { saved: false, ...result };
    const { close } = open();
    fillNew();
    press('Add influencer');
    expect((await screen.findByRole('alert')).textContent).toContain(text);
    expect(close).not.toHaveBeenCalled();
  });

  it('shows a taken code at the code field and puts the cursor there', async () => {
    responses['/admin/influencers'] = { saved: false, reason: 'code_taken', takenBy: 'Lena Park' };
    open();
    fillNew();
    press('Add influencer');
    await screen.findByRole('alert');
    const code = screen.getByLabelText(/^Code/);
    expect(code.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(code);
    type(/^Code/, 'LENA2');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains a failed request', async () => {
    delete responses['/admin/influencers'];
    open();
    fillNew();
    press('Add influencer');
    expect((await screen.findByRole('alert')).textContent).toContain("couldn't save this");
  });

  it('asks which workspace when the person owns several, and forgets it for another email', async () => {
    responses['/admin/influencers'] = {
      saved: false, reason: 'choose_workspace', workspaces: [{ id: 'org_a', name: 'Lena Studio' }, { id: 'org_b', name: 'Lena Shop' }],
    };
    const { onSaved } = open();
    fillNew();
    press('Add influencer');
    fireEvent.change(await screen.findByLabelText(/Which one gets/), { target: { value: 'org_b' } });
    responses['/admin/influencers'] = { saved: true, id: 'inf_1' };
    press('Add influencer');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent().body.organizationId).toBe('org_b');

    type(/Account email/, 'other@example.com');
    expect(screen.queryByLabelText(/Which one gets/)).toBeNull();
  });

  it('reminds about the founding price above 20% but still saves', async () => {
    responses['/admin/influencers'] = { saved: true, id: 'inf_1' };
    const { onSaved } = open();
    fillNew();
    type(/Discount/, '20');
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
    type(/Discount/, '25');
    expect((await screen.findByRole('status')).textContent).toContain('monthly customers get 20%, not 25%');
    press('Add influencer');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('asks before a change gives free months at once', async () => {
    responses['/admin/influencers/inf_1'] = { saved: false, reason: 'confirm_free_months', freeMonths: 2 };
    const { onSaved } = open(lena);
    type(/Then one every/, '1');
    fireEvent.click(screen.getByRole('checkbox'));
    press('Save changes');
    expect((await screen.findByRole('alert')).textContent).toContain('2 more free months right away');
    expect(sent().body).toMatchObject({ active: false, confirmed: false, rewardEvery: 1 });

    responses['/admin/influencers/inf_1'] = { saved: true, id: 'inf_1' };
    press('Save and give them');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent()).toMatchObject({ url: '/admin/influencers/inf_1', method: 'PUT', body: { confirmed: true } });
  });
});
