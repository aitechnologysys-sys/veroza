import { createHash, randomBytes } from 'crypto';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

const KEY = randomBytes(32).toString('base64');

const service = (env: Record<string, string> = {}) => {
  for (const name of [
    'ENCRYPTION_PROVIDER',
    'ENCRYPTION_KEY',
    'ENCRYPTION_READ_ONLY',
  ]) {
    delete process.env[name];
  }
  Object.assign(process.env, env);
  return new EncryptionService();
};
const on = { ENCRYPTION_PROVIDER: 'local', ENCRYPTION_KEY: KEY };

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  service();
  jest.restoreAllMocks();
});

describe('EncryptionService', () => {
  it('changes nothing until a provider is set', async () => {
    const off = service({ ENCRYPTION_KEY: KEY });
    await off.onModuleInit();
    await expect(off.encrypt('token')).resolves.toBe('token');
    await expect(off.decrypt('token')).resolves.toBe('token');
  });

  // Upstream's format: a later upstream sync must be able to read our rows.
  it('stores enc:v1:<key fingerprint>:<base64>, and reads it back', async () => {
    const encryption = service(on);
    const value = await encryption.encrypt('tökén:1');
    const id = createHash('sha256')
      .update(Buffer.from(KEY, 'base64'))
      .digest('hex')
      .slice(0, 8);
    const [prefix, version, keyId, data] = value.split(':');
    expect([prefix, version, keyId]).toEqual(['enc', 'v1', id]);
    expect(Buffer.from(data, 'base64')).toHaveLength(
      12 + Buffer.byteLength('tökén:1') + 16
    );
    await expect(encryption.decrypt(value)).resolves.toBe('tökén:1');
  });

  it('reads plain values and leaves empty ones alone', async () => {
    const encryption = service(on);
    await expect(encryption.decrypt('plain')).resolves.toBe('plain');
    await expect(encryption.encrypt('')).resolves.toBe('');
    await expect(
      encryption.encryptFields({ token: '', refreshToken: null as any }, [
        'token',
        'refreshToken',
      ])
    ).resolves.toEqual({ token: '', refreshToken: null });
  });

  it('read only: reads encrypted values, stores new ones plain', async () => {
    const value = await service(on).encrypt('token');
    const readOnly = service({ ...on, ENCRYPTION_READ_ONLY: 'true' });
    await expect(readOnly.decrypt(value)).resolves.toBe('token');
    await expect(readOnly.encrypt('new')).resolves.toBe('new');
  });

  // Otherwise a stolen database plus any account would be enough to read it.
  it('refuses a typed value that looks encrypted, also while it is off', async () => {
    const stolen = await service(on).encrypt('secret of another customer');
    await expect(service(on).encrypt(stolen)).rejects.toThrow('prefix');
    await expect(service().encrypt(stolen)).rejects.toThrow('prefix');
  });

  it('refuses another key, no key and a changed value', async () => {
    const value = await service(on).encrypt('token');
    const other = service({
      ...on,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    });
    await expect(other.decrypt(value)).rejects.toThrow('encrypted with the key');
    await expect(service().decrypt(value)).rejects.toThrow(
      'ENCRYPTION_PROVIDER'
    );
    const data = Buffer.from(value.split(':')[3], 'base64');
    data[13] ^= 1;
    const changed = `${value.split(':').slice(0, 3).join(':')}:${data.toString('base64')}`;
    await expect(service(on).decrypt(changed)).rejects.toThrow();
  });

  it('stops the start on a missing or short key and on an unknown provider', async () => {
    await expect(
      service({ ENCRYPTION_PROVIDER: 'local' }).onModuleInit()
    ).rejects.toThrow('32 bytes');
    await expect(
      service({ ...on, ENCRYPTION_KEY: 'c2hvcnQ=' }).onModuleInit()
    ).rejects.toThrow('32 bytes');
    expect(() => service({ ENCRYPTION_PROVIDER: 'locall' })).toThrow(
      'Unknown encryption provider'
    );
    await expect(service(on).onModuleInit()).resolves.toBeUndefined();
  });

  it('for a deletion, reads a damaged value as empty and the other one normally', async () => {
    const encryption = service(on);
    const refreshToken = await encryption.encrypt('refresh');
    await expect(
      encryption.decryptReadable({ token: 'enc:v1:x:y', refreshToken }, [
        'token',
        'refreshToken',
      ])
    ).resolves.toEqual({ token: '', refreshToken: 'refresh' });
  });
});
