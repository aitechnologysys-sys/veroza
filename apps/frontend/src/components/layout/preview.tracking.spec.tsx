/**
 * @jest-environment @happy-dom/jest-environment
 */
import { render } from '@testing-library/react';

let mockPath: string;
const mockPlausible = jest.fn();
const mockSentry = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => mockPath }));
jest.mock('next-plausible', () => ({
  __esModule: true,
  default: ({ children, ...props }: any) => {
    mockPlausible(props);
    return children;
  },
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ sentryDsn: 'dsn', environment: 'production' }),
}));
jest.mock('@gitroom/react/sentry/initialize.sentry.client', () => ({
  initializeSentryClient: (...args: any[]) => mockSentry(...args),
}));

import { PlausibleComponent } from '@gitroom/frontend/components/layout/plausible.component';
import { SentryComponent } from '@gitroom/frontend/components/layout/sentry.component';

const page = () => (
  <SentryComponent>
    <PlausibleComponent domain="app.example.test">the page</PlausibleComponent>
  </SentryComponent>
);

describe('tracking around the page', () => {
  beforeEach(() => jest.clearAllMocks());

  it("shows the client's page without Plausible or Sentry, also after they move on", () => {
    mockPath = '/p/post1';
    const { container, rerender } = render(page());

    expect(container.textContent).toBe('the page');
    expect(mockPlausible).toHaveBeenLastCalledWith({ domain: 'app.example.test', enabled: false });

    mockPath = '/launches';
    rerender(page());
    expect(mockSentry).not.toHaveBeenCalled();
  });

  it('starts both everywhere else', () => {
    mockPath = '/launches';
    render(page());

    // undefined: Plausible decides, it only runs in production
    expect(mockPlausible).toHaveBeenLastCalledWith({ domain: 'app.example.test', enabled: undefined });
    expect(mockSentry).toHaveBeenCalledWith('production', 'dsn');
  });
});
