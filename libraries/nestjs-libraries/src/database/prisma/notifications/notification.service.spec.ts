import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';

const MESSAGE = 'Error posting for <b>Crumb</b> & Co. See https://app.example.test/p/1?a=1&b=2';
const HTML = 'Error posting for &lt;b&gt;Crumb&lt;/b&gt; &amp; Co. See https://app.example.test/p/1?a=1&amp;b=2';

describe('NotificationService.inAppNotification', () => {
  const setup = () => {
    const createNotification = jest.fn();
    const sendEmail = jest.fn();
    const signalWithStart = jest.fn(async (..._args: any[]) => undefined);
    const service = new NotificationService(
      { createNotification } as any,
      { sendEmail } as any,
      {
        getAllUsersOrgs: async () => ({
          users: [{ user: { email: 'dana@example.test', sendSuccessEmails: true, sendFailureEmails: true } }],
        }),
      } as any,
      { client: { getRawClient: () => ({ workflow: { signalWithStart } }) } } as any
    );
    return { service, createNotification, sendEmail, signalWithStart };
  };

  it('keeps the text as it is in the app, and sends no email unless asked', async () => {
    const { service, createNotification, sendEmail, signalWithStart } = setup();

    await service.inAppNotification('org1', 'Subject', MESSAGE);

    expect(createNotification).toHaveBeenCalledWith('org1', MESSAGE);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(signalWithStart).not.toHaveBeenCalled();
  });

  it('a name with HTML in it is only text in an email', async () => {
    const { service, sendEmail } = setup();

    await service.inAppNotification('org1', 'Subject', MESSAGE, true);

    expect(sendEmail.mock.calls[0].slice(0, 3)).toEqual(['dana@example.test', 'Subject', HTML]);
  });

  it('and in the digest', async () => {
    const { service, signalWithStart } = setup();

    await service.inAppNotification('org1', 'Subject', MESSAGE, true, true);

    expect(signalWithStart.mock.calls[0][1].signalArgs).toEqual([
      [{ title: 'Subject', message: HTML, type: 'success' }],
    ]);
  });
});
