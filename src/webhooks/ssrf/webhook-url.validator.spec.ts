import {
  isPrivateAddress,
  SsrfBlockedError,
  WebhookUrlValidator,
} from './webhook-url.validator';

const PUBLIC_LOOKUP = async () => [{ address: '93.184.216.34', family: 4 }];

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
  ])('bloqueia IPv4/IPv6 privado %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    'fec0::1', // fec0::/10 site-local
    'feff::1',
    '64:ff9b::7f00:1', // 64:ff9b::/96 NAT64 embutindo 127.0.0.1
    '64:ff9b::a00:1',
    '2001:db8::1', // 2001:db8::/32 documentação
  ])('bloqueia IPv6 reservado %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1'])(
    'bloqueia IPv4 mapeado em IPv6 %s',
    (ip) => {
      expect(isPrivateAddress(ip)).toBe(true);
    },
  );

  it.each([
    '8.8.8.8',
    '93.184.216.34',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
  ])('permite público %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  it('trata valor que não é IP como privado', () => {
    expect(isPrivateAddress('not-an-ip')).toBe(true);
  });
});

describe('WebhookUrlValidator', () => {
  const publicValidator = new WebhookUrlValidator(PUBLIC_LOOKUP);
  const privateValidator = new WebhookUrlValidator(async () => [
    { address: '10.0.0.9', family: 4 },
  ]);

  afterEach(() => {
    delete process.env.WEBHOOKS_ALLOW_INSECURE;
  });

  it('aceita https público', async () => {
    await expect(
      publicValidator.validate('https://example.com/hook'),
    ).resolves.toBeInstanceOf(URL);
  });

  it('bloqueia http sem a flag de teste', async () => {
    await expect(
      publicValidator.validate('http://example.com/hook'),
    ).rejects.toThrow(/https/);
  });

  it('permite http com WEBHOOKS_ALLOW_INSECURE=true', async () => {
    process.env.WEBHOOKS_ALLOW_INSECURE = 'true';
    await expect(
      publicValidator.validate('http://example.com/hook'),
    ).resolves.toBeInstanceOf(URL);
  });

  it('bloqueia localhost, .internal e credenciais embutidas', async () => {
    await expect(
      publicValidator.validate('https://localhost/hook'),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      publicValidator.validate('https://svc.internal/hook'),
    ).rejects.toThrow(/interno/);
    await expect(
      publicValidator.validate('https://user:pass@example.com/hook'),
    ).rejects.toThrow(/credenciais/);
  });

  it('bloqueia IP literal privado', async () => {
    await expect(
      publicValidator.validate('https://127.0.0.1/hook'),
    ).rejects.toThrow(/privado/);
    await expect(
      publicValidator.validate('https://[::1]/hook'),
    ).rejects.toThrow(/privado/);
  });

  it('bloqueia host cujo DNS resolve para IP privado', async () => {
    await expect(
      privateValidator.validate('https://example.com/hook'),
    ).rejects.toThrow(/privado/);
  });

  it('bloqueia quando o DNS falha ou devolve vazio', async () => {
    const failing = new WebhookUrlValidator(async () => {
      throw new Error('boom');
    });
    await expect(failing.validate('https://example.com/hook')).rejects.toThrow(
      /resolver/,
    );
    const empty = new WebhookUrlValidator(async () => []);
    await expect(empty.validate('https://example.com/hook')).rejects.toThrow(
      /resolver/,
    );
  });
});
