/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement, type ReactElement, type ReactNode } from 'react';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockFetch = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string, values: Record<string, unknown> = {}) =>
    fallback.replace(/{{(\w+)}}/g, (_match, name) => String(values[name])),
}));
const mockCloseCurrent = jest.fn();
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ closeCurrent: mockCloseCurrent }),
}));
jest.mock('@gitroom/react/form/button', () => ({
  Button: ({ children, secondary, ...props }: any) => <button {...props}>{children}</button>,
}));

import {
  FoundingMemberCard,
  InviteDiscountNote,
  confirmFoundingCancel,
  planDiscountPercent,
  useFoundingMembership,
} from '@gitroom/frontend/components/billing/founding.member';

const MEMBER = { member: true, period: 'YEARLY' as const, percent: 45, percents: { MONTHLY: 20, YEARLY: 45 } };

describe('FoundingMemberCard', () => {
  it('shows a founding member their locked discount', () => {
    render(<FoundingMemberCard membership={{ member: true, period: 'YEARLY', percent: 45 }} />);

    expect(screen.getByText('Founding member')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain("45% off yearly — your founding price is kept for as long as you're subscribed.");
  });

  it('still shows the badge when the percent is unknown', () => {
    render(<FoundingMemberCard membership={{ member: true, period: null, percent: null }} />);
    expect(screen.getByRole('status').textContent).toBe(
      "Founding memberyour founding price is kept for as long as you're subscribed."
    );
  });

  it("tells a member viewing the other period what their founding discount becomes", () => {
    render(<FoundingMemberCard membership={MEMBER} viewing="MONTHLY" />);
    expect(screen.getByRole('status').textContent).toContain('On monthly, your founding discount is 20%.');
  });

  it('says nothing extra on their own period', () => {
    render(<FoundingMemberCard membership={MEMBER} viewing="YEARLY" />);
    expect(screen.getByRole('status').textContent).not.toContain('your founding discount is');
  });

  it('shows nothing for everyone else', () => {
    const { container } = render(<FoundingMemberCard membership={{ member: false }} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('planDiscountPercent', () => {
  it("gives a member the founding percent of the period they're looking at", () => {
    expect(planDiscountPercent(MEMBER, 'STANDARD', 'MONTHLY')).toBe(20);
    expect(planDiscountPercent(MEMBER, 'PRO', 'YEARLY')).toBe(45);
  });

  it('never puts a founding price on the FREE card', () => {
    expect(planDiscountPercent(MEMBER, 'FREE', 'YEARLY')).toBeUndefined();
  });

  it('gives nothing to non-members, before the status loads, or without known percents', () => {
    expect(planDiscountPercent({ member: false }, 'STANDARD', 'YEARLY')).toBeUndefined();
    expect(planDiscountPercent(undefined, 'STANDARD', 'YEARLY')).toBeUndefined();
    expect(planDiscountPercent({ ...MEMBER, percents: null }, 'STANDARD', 'YEARLY')).toBeUndefined();
  });
});

describe('an influencer discount', () => {
  const INVITED = { member: false, invite: { percent: 10, endsAt: '2028-01-02T12:00:00.000Z' } };

  it('is on every paid card, monthly and yearly', () => {
    expect(planDiscountPercent(INVITED, 'STANDARD', 'MONTHLY')).toBe(10);
    expect(planDiscountPercent(INVITED, 'PRO', 'YEARLY')).toBe(10);
    expect(planDiscountPercent(INVITED, 'FREE', 'MONTHLY')).toBeUndefined();
  });

  it('says until when it lasts', () => {
    render(<InviteDiscountNote membership={INVITED} />);
    expect(screen.getByRole('status').textContent).toBe(
      'Your creator code takes 10% off until 2 Jan, 2028. After that you pay the regular price.'
    );
  });

  it.each([
    ['before the status loads', undefined],
    ['without a code', { member: false }],
    ['when Stripe gives no end date', { member: false, invite: { percent: 10, endsAt: null } }],
  ])('shows no note %s', (_label, membership) => {
    const { container } = render(<InviteDiscountNote membership={membership} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('confirmFoundingCancel', () => {
  const open = (notes: string[] = []) => {
    let modal: { title: string; onClose: () => void; children: ReactElement } | undefined;
    const answer = confirmFoundingCancel((params: any) => (modal = params), 'Cancel subscription', MEMBER, notes);
    render(modal!.children);
    return { answer, modal: modal! };
  };

  beforeEach(() => mockCloseCurrent.mockClear());

  it('warns that the founding price ends for good, with keeping it as the main action', async () => {
    const { answer, modal } = open(['Your team members will be disabled']);

    expect(modal.title).toBe('Cancel subscription');
    expect(screen.getByRole('alert').textContent).toContain('Founding member · 45% off yearly');
    expect(screen.getByRole('alert').textContent).toContain("it won't come back if you subscribe again");
    expect(screen.getByText('Your team members will be disabled')).toBeTruthy();
    const [keep, cancel] = screen.getAllByRole('button');
    expect(keep.textContent).toBe('Keep my founding price');
    expect(cancel.textContent).toBe('Cancel anyway');

    fireEvent.click(keep);
    await expect(answer).resolves.toBe(false);
    expect(mockCloseCurrent).toHaveBeenCalled();
  });

  it('cancels only on "Cancel anyway"', async () => {
    const { answer } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel anyway' }));
    await expect(answer).resolves.toBe(true);
  });

  it('keeps the subscription when the dialog is closed', async () => {
    const { answer, modal } = open();
    modal.onClose();
    await expect(answer).resolves.toBe(false);
  });
});

describe('useFoundingMembership', () => {
  it("reads the org's founding status", async () => {
    mockFetch.mockResolvedValue({ json: async () => ({ member: true, period: 'MONTHLY', percent: 20 }) });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(SWRConfig, { value: { provider: () => new Map() } }, children);

    const { result } = renderHook(() => useFoundingMembership(), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ member: true, period: 'MONTHLY', percent: 20 }));
    expect(mockFetch).toHaveBeenCalledWith('/billing/founding');
  });
});
