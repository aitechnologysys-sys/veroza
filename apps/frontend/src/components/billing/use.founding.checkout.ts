'use client';

import { useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { FoundingOffer } from '@gitroom/frontend/components/billing/founding.offer.banner';

export interface FoundingSeats {
  total: number;
  left: number;
  state: 'open' | 'closed' | 'off';
  percents?: { MONTHLY: number; YEARLY: number };
}

const useFoundingSeats = (enabled: boolean) => {
  const fetch = useFetch();
  return useSWR<FoundingSeats>(
    enabled ? '/public/founding-seats' : null,
    async () => (await fetch('/public/founding-seats')).json(),
    { revalidateOnFocus: false }
  );
};

/**
 * The paywall's founding offer: the discount comes from this org's checkout
 * session; the seat is reserved when the customer presses pay.
 * `onSeatsTaken` reloads the checkout (it then comes back at the regular price).
 */
export const useFoundingCheckout = (
  founding: FoundingOffer | undefined,
  onSeatsTaken: () => void
) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const t = useT();
  const [seatsTaken, setSeatsTaken] = useState(false);
  const { data: seats } = useFoundingSeats(!!founding);

  const reserveSeat = useCallback(async () => {
    try {
      const res = await fetch('/billing/founding/reserve', { method: 'POST' });
      if (!res.ok) {
        throw new Error(String(res.status));
      }
      const { result } = await res.json();
      if (result === 'reserved') {
        return true;
      }
      setSeatsTaken(result === 'full' || result === 'closed');
      onSeatsTaken();
      return false;
    } catch (err) {
      toaster.show(
        t(
          'billing_founding_reserve_failed',
          "We couldn't hold your founding seat. Please try again."
        ),
        'warning'
      );
      return false;
    }
  }, [onSeatsTaken]);

  // "23.20", or "29" when there are no cents.
  const priceFor = (full: number) => {
    const price = founding
      ? Math.round(full * (100 - founding.percent)) / 100
      : full;
    return Number.isInteger(price) ? String(price) : price.toFixed(2);
  };

  return {
    seatsTaken,
    seatsLeft: seats?.state === 'open' ? seats.left : null,
    seatsTotal: seats?.total,
    percents: founding && seats?.state === 'open' ? seats.percents : undefined,
    reserveSeat: founding ? reserveSeat : undefined,
    priceFor,
  };
};
