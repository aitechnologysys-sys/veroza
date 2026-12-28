// Runs without a browser on purpose: this is what the server sends to the client.
import { renderToString } from 'react-dom/server';

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import { ApprovalHistory } from '@gitroom/frontend/components/approvals/approval.history';

describe('ApprovalHistory on the server', () => {
  it('leaves the times to the browser, the server does not know the timezone of the reader', () => {
    const html = renderToString(
      <ApprovalHistory
        history={[{ id: 'e1', type: 'MOVED', version: 1, byTeam: true, createdAt: '2027-01-02T10:00:00.000Z' }]}
      />
    );

    expect(html).toContain('The post moved to another time');
    expect(html).not.toMatch(/2 Jan|10:00 AM/);
  });

  it('speaks of the team when it is not told who it was', () => {
    const html = renderToString(
      <ApprovalHistory
        history={[
          { id: 'e1', type: 'APPROVED', version: 1, byTeam: true, name: null, createdAt: '2027-01-02T10:00:00.000Z' },
        ]}
      />
    );

    expect(html).toContain('The team marked version');
  });
});
