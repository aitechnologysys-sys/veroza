import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';

const mockSend = jest.fn(async (..._args: any[]) => ({ data: { id: 'email1' }, error: null as any }));
jest.mock('resend', () => ({
  Resend: class {
    emails = { send: (...args: any[]) => mockSend(...args) };
  },
}));

describe('EmailService provider', () => {
  const env = { ...process.env };

  beforeEach(() => {
    mockSend.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    delete process.env.EMAIL_SENDING_ENABLED;
    Object.assign(process.env, {
      RESEND_API_KEY: 'key',
      EMAIL_FROM_ADDRESS: 'hello@example.test',
      EMAIL_FROM_NAME: 'Postaryx',
    });
  });
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  const create = (provider: string, url?: string) => {
    process.env.EMAIL_PROVIDER = provider;
    if (url === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = url;
    return new EmailService({} as any);
  };

  it.each(['https://app.postaryx.com', 'https://app.postaryx.com/'])(
    'Resend sends from production (%s)',
    async (url) => {
      const service = create('resend', url);

      await service.sendEmailSync('maria@example.test', 'Hi', '<p>Hi</p>');

      expect(service.hasProvider()).toBe(true);
      expect(mockSend).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    'http://localhost:4200',
    'https://staging.postaryx.com',
    'https://app.postaryx.com.example.test',
    'http://app.postaryx.com',
    '',
    undefined,
  ])('Resend never sends from %s, and nobody has to activate by email', async (url) => {
    const service = create('resend', url);

    await service.sendEmailSync('maria@example.test', 'Hi', '<p>Hi</p>');

    expect(service.hasProvider()).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it.each([
    ['true', 'https://new-domain.example.test', true],
    ['false', 'https://app.postaryx.com', false],
    ['', 'https://app.postaryx.com', true],
  ])('EMAIL_SENDING_ENABLED=%s at %s: sends is %s', (enabled, url, sends) => {
    process.env.EMAIL_SENDING_ENABLED = enabled;

    expect(create('resend', url).hasProvider()).toBe(sends);
    expect(jest.mocked(console.warn).mock.calls.length).toBe(sends ? 0 : 1);
  });

  it('a channel name in the subject is only text in the email', async () => {
    const service = create('resend', 'https://app.postaryx.com');

    await service.sendEmailSync('maria@example.test', 'Error for <b>Crumb</b>', '<p>Hi</p>');

    const { subject, html } = mockSend.mock.calls[0][0];
    expect(subject).toBe('Error for <b>Crumb</b>');
    expect(html).toContain('Error for &lt;b&gt;Crumb&lt;/b&gt;</h1>');
    expect(html).toContain('<p>Hi</p>');
  });

  it('a local mail server still works for testing', () => {
    expect(create('nodemailer', 'http://localhost:4200').emailService.name).toBe('nodemailer');
  });
});
