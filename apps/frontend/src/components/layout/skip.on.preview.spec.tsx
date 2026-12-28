import { renderToStaticMarkup } from 'react-dom/server';

let mockPath: string | null;
jest.mock('next/navigation', () => ({ usePathname: () => mockPath }));

import { SkipOnPreview } from '@gitroom/frontend/components/layout/skip.on.preview';

describe('SkipOnPreview', () => {
  it.each([
    ['/p/post1', ''],
    ['/launches', 'tracking'],
    ['/plugs', 'tracking'],
    [null, 'tracking'],
  ])('on %s it renders "%s"', (path, html) => {
    mockPath = path;

    expect(renderToStaticMarkup(<SkipOnPreview>tracking</SkipOnPreview>)).toBe(html);
  });
});
