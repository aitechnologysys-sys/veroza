/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement, type ReactNode } from 'react';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const mockFetch = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import {
  FoundingMemberCard,
  foundingCancelWarning,
  useFoundingMembership,
} from '@gitroom/frontend/components/billing/founding.member';

const t = (_key: string, fallback: string) => fallback;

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

  it('shows nothing for everyone else', () => {
    const { container } = render(<FoundingMemberCard membership={{ member: false }} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('foundingCancelWarning', () => {
  it('warns a founding member that the price ends for good', () => {
    expect(foundingCancelWarning(t, { member: true, period: 'MONTHLY', percent: 20 })).toContain(
      "it won't come back if you subscribe again"
    );
  });

  it('adds nothing for everyone else', () => {
    expect(foundingCancelWarning(t, { member: false })).toBe('');
    expect(foundingCancelWarning(t, undefined)).toBe('');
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
