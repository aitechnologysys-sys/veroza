jest.mock('@sentry/nextjs', () => ({
  init: jest.fn(),
  consoleLoggingIntegration: jest.fn(() => ({ name: 'Console' })),
}));

import * as Sentry from '@sentry/nextjs';
import { initializeSentryServer } from '@gitroom/react/sentry/initialize.sentry.server';

describe('Sentry on the Next.js server', () => {
  it.each(['beforeSend', 'beforeSendTransaction'])("%s removes the secret of a client's link", (hook) => {
    initializeSentryServer('production', 'dsn');
    const options = (Sentry.init as jest.Mock).mock.calls.at(-1)[0];

    const sent = options[hook](
      {
        request: { url: 'https://app.example.test/p/post1?token=SHHH', query_string: 'token=SHHH' },
        breadcrumbs: [{ data: { url: 'http://localhost:3000/public/posts/post1/approval?token=SHHH' } }],
        spans: [{ description: 'GET /public/posts/post1/approval?token=SHHH' }],
      },
      {}
    );

    expect(JSON.stringify(sent)).not.toContain('SHHH');
    expect(sent.request.url).toContain('/p/post1');
  });
});
