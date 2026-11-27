/**
 * @jest-environment @happy-dom/jest-environment
 */
import { render, screen } from '@testing-library/react';

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import { FoundingOfferBanner, FoundingSeatsTaken } from '@gitroom/frontend/components/billing/founding.offer.banner';

describe('FoundingOfferBanner', () => {
  it('shows the yearly founding discount and the seats left', () => {
    render(<FoundingOfferBanner offer={{ percent: 45, period: 'YEARLY' }} left={63} total={100} />);

    expect(screen.getByRole('region', { name: 'Founding offer' })).toBeTruthy();
    expect(screen.getByText('45%')).toBeTruthy();
    expect(screen.getByText('45% off yearly')).toBeTruthy();
    expect(screen.getByText('63 of 100 seats left')).toBeTruthy();
    expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('37');
  });

  it('shows the monthly discount without a count when none is known', () => {
    render(<FoundingOfferBanner offer={{ percent: 20, period: 'MONTHLY' }} left={null} />);

    expect(screen.getByText('20% off monthly')).toBeTruthy();
    expect(screen.queryByRole('meter')).toBeNull();
  });
});

describe('FoundingSeatsTaken', () => {
  it('tells the customer nothing was charged', () => {
    render(<FoundingSeatsTaken />);
    expect(screen.getByRole('status').textContent).toContain('nothing was charged');
  });
});
