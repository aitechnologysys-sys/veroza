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

  it('a local mail server still works for testing', () => {
    expect(create('nodemailer', 'http://localhost:4200').emailService.name).toBe('nodemailer');
  });
});
