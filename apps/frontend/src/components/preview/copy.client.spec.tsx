/**
 * @jest-environment @happy-dom/jest-environment
 */
import { fireEvent, render, screen } from '@testing-library/react';

const mockCopy = jest.fn();
jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));
jest.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: jest.fn() }) }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import { CopyClient } from '@gitroom/frontend/components/preview/copy.client';

describe('Share with a client', () => {
  it.each([
    ['secret', '?token=secret'],
    [undefined, ''],
  ])('with token %s the copied link ends with "%s"', (token, end) => {
    window.history.pushState({}, '', '/p/post1?share=true');
    const page = window.location.href.split('?')[0];
    render(<CopyClient token={token} />);

    fireEvent.click(screen.getByRole('button'));

    expect(mockCopy).toHaveBeenLastCalledWith(`${page}${end}`);
  });
});
