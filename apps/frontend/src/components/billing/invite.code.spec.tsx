/**
 * @jest-environment @happy-dom/jest-environment
 */
import { act, render, renderHook } from '@testing-library/react';

let mockQuery = '';
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mockQuery) }));

import { InviteSaver, useInviteCode } from '@gitroom/frontend/components/billing/invite.code';

const DAY = 86_400_000;
const visit = (query: string) => {
  mockQuery = query;
  render(<InviteSaver />).unmount();
};
const savedCode = () => renderHook(() => useInviteCode()).result.current.code;

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

describe('invite link', () => {
  it('remembers the code, and the newest link wins', () => {
    visit('invite=lena');
    expect(savedCode()).toBe('LENA');
    visit('invite=TOMAS');
    expect(savedCode()).toBe('TOMAS');
  });

  it('keeps the code when a later visit has none', () => {
    visit('invite=LENA');
    visit('ref=newsletter');
    visit('invite=%20');
    expect(savedCode()).toBe('LENA');
  });

  it('leaves the existing ref tracking alone', () => {
    localStorage.setItem('utm', '"newsletter"');
    visit('invite=LENA&ref=newsletter');
    expect(localStorage.getItem('utm')).toBe('"newsletter"');
  });

  it('forgets the code after 30 days', () => {
    visit('invite=LENA');
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 29 * DAY);
    expect(savedCode()).toBe('LENA');
    jest.spyOn(Date, 'now').mockReturnValue(now + 31 * DAY);
    expect(savedCode()).toBe('');
  });

  it('can be removed', () => {
    visit('invite=LENA');
    const { result } = renderHook(() => useInviteCode());
    act(() => result.current.setCode(''));
    expect(result.current.code).toBe('');
    expect(savedCode()).toBe('');
  });
});
