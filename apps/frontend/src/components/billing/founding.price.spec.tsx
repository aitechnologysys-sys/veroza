/**
 * @jest-environment @happy-dom/jest-environment
 */
import { render, screen } from '@testing-library/react';

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import {
  FoundingPill,
  FoundingPriceLine,
  PriceFigure,
  foundingPrice,
} from '@gitroom/frontend/components/billing/founding.price';

describe('foundingPrice', () => {
  it('takes the founding percent off and keeps two decimals', () => {
    expect(foundingPrice(29, 20)).toBe('23.20');
    expect(foundingPrice(278, 45)).toBe('152.90');
  });

  it('drops the decimals for whole prices and leaves the price alone without a percent', () => {
    expect(foundingPrice(50, 20)).toBe('40');
    expect(foundingPrice(29, undefined)).toBe('29');
    expect(foundingPrice(29, null)).toBe('29');
  });
});

describe('PriceFigure', () => {
  it('shows the cents smaller than the dollars', () => {
    render(<PriceFigure price="152.90" />);
    expect(screen.getByText('.90')).toBeTruthy();
    expect(screen.getByText('.90').parentElement!.textContent).toBe('$152.90');
  });

  it('shows a whole price without cents', () => {
    const { container } = render(<PriceFigure price="40" />);
    expect(container.textContent).toBe('$40');
  });
});

describe('FoundingPill', () => {
  it('is Ember on the selected period and muted on the other', () => {
    render(
      <>
        <FoundingPill percent={45} active />
        <FoundingPill percent={20} active={false} />
      </>
    );
    expect(screen.getByText('−45%').className).toContain('text-accentText');
    expect(screen.getByText('−20%').className).toContain('text-newTextColor/75');
  });
});

describe('FoundingPriceLine', () => {
  it('strikes the regular price and names the founding discount', () => {
    render(<FoundingPriceLine regular={278} percent={45} />);
    expect(screen.getByText('$278').className).toContain('line-through');
    expect(screen.getByText('−45%').className).toContain('text-accentText');
    expect(screen.getByText('−45%').parentElement!.textContent).toBe('Founding −45%');
  });

  it('turns white on the current plan card', () => {
    render(<FoundingPriceLine regular={29} percent={20} inverted />);
    expect(screen.getByText('−20%').className).toBe('text-white');
  });
});
