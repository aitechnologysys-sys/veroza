/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement, type ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import {
  useFeatures,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';

const withVariables = (props: Record<string, unknown>) => ({ children }: { children: ReactNode }) =>
  createElement(VariableContextComponent as any, props, children);

describe('useFeatures', () => {
  it('every feature is off when the server sends none', () => {
    const { result } = renderHook(() => useFeatures(), { wrapper: withVariables({}) });

    expect(result.current).toEqual({
      publicApi: false,
      aiAgent: false,
      webhooks: false,
      repeatPosts: false,
      clipping: false,
    });
  });

  it('returns what the server layout passed', () => {
    const features = { publicApi: true, aiAgent: false, webhooks: true, repeatPosts: false, clipping: false };
    const { result } = renderHook(() => useFeatures(), { wrapper: withVariables({ features }) });

    expect(result.current).toEqual(features);
  });
});
