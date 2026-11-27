/**
 * @jest-environment @happy-dom/jest-environment
 */
import { renderHook, act, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { createElement, type ReactNode } from 'react';

const mockFetch = jest.fn();
const mockShow = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({ useFetch: () => mockFetch }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: mockShow }) }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import { useFoundingCheckout } from '@gitroom/frontend/components/billing/use.founding.checkout';

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
const fresh = ({ children }: { children: ReactNode }) =>
  createElement(SWRConfig, { value: { provider: () => new Map(), dedupingInterval: 0 } }, children);

const monthly = { percent: 20, period: 'MONTHLY' as const };

beforeEach(() => {
  mockFetch.mockReset();
  mockShow.mockReset();
});

describe('useFoundingCheckout', () => {
  it('changes nothing for a customer without the founding offer', () => {
    const { result } = renderHook(() => useFoundingCheckout(undefined, jest.fn()), { wrapper: fresh });

    expect(result.current.reserveSeat).toBeUndefined();
    expect(result.current.priceFor(29)).toBe('29');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('shows founding prices: 20% off monthly, 45% off yearly', () => {
    mockFetch.mockResolvedValue(json({ total: 100, left: 63, state: 'open' }));
    const monthlyHook = renderHook(() => useFoundingCheckout(monthly, jest.fn()), { wrapper: fresh });
    const yearlyHook = renderHook(() => useFoundingCheckout({ percent: 45, period: 'YEARLY' }, jest.fn()), { wrapper: fresh });

    expect(monthlyHook.result.current.priceFor(29)).toBe('23.20');
    expect(yearlyHook.result.current.priceFor(278)).toBe('152.90');
  });

  it('shows the live seat count while the offer is open', async () => {
    mockFetch.mockResolvedValue(json({ total: 100, left: 63, state: 'open' }));
    const { result } = renderHook(() => useFoundingCheckout(monthly, jest.fn()), { wrapper: fresh });

    await waitFor(() => expect(result.current.seatsLeft).toBe(63));
    expect(result.current.seatsTotal).toBe(100);
    expect(mockFetch).toHaveBeenCalledWith('/public/founding-seats');
  });

  it('lets the payment go ahead once the seat is reserved', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === '/billing/founding/reserve' ? json({ result: 'reserved' }) : json({ total: 100, left: 63, state: 'open' })
    );
    const onTaken = jest.fn();
    const { result } = renderHook(() => useFoundingCheckout(monthly, onTaken), { wrapper: fresh });

    let allowed = false;
    await act(async () => {
      allowed = await result.current.reserveSeat!();
    });

    expect(allowed).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith('/billing/founding/reserve', { method: 'POST' });
    expect(onTaken).not.toHaveBeenCalled();
  });

  it('stops the payment and reloads the checkout when the last seats were just taken', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === '/billing/founding/reserve' ? json({ result: 'full' }) : json({ total: 100, left: 0, state: 'open' })
    );
    const onTaken = jest.fn();
    const { result } = renderHook(() => useFoundingCheckout(monthly, onTaken), { wrapper: fresh });

    let allowed = true;
    await act(async () => {
      allowed = await result.current.reserveSeat!();
    });

    expect(allowed).toBe(false);
    expect(onTaken).toHaveBeenCalled();
    expect(result.current.seatsTaken).toBe(true);
  });

  it('reloads the checkout without the "seats taken" message when the org is not eligible', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === '/billing/founding/reserve' ? json({ result: 'ineligible' }) : json({ total: 100, left: 63, state: 'open' })
    );
    const onTaken = jest.fn();
    const { result } = renderHook(() => useFoundingCheckout(monthly, onTaken), { wrapper: fresh });

    await act(async () => {
      await result.current.reserveSeat!();
    });

    expect(onTaken).toHaveBeenCalled();
    expect(result.current.seatsTaken).toBe(false);
  });

  it('stops the payment and asks to retry when the reservation call fails', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === '/billing/founding/reserve' ? json({}, false) : json({ total: 100, left: 63, state: 'open' })
    );
    const onTaken = jest.fn();
    const { result } = renderHook(() => useFoundingCheckout(monthly, onTaken), { wrapper: fresh });

    let allowed = true;
    await act(async () => {
      allowed = await result.current.reserveSeat!();
    });

    expect(allowed).toBe(false);
    expect(onTaken).not.toHaveBeenCalled();
    expect(mockShow).toHaveBeenCalledWith("We couldn't hold your founding seat. Please try again.", 'warning');
  });
});
