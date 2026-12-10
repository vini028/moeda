import { createPinnedLookup } from './webhook.transport';
import {
  SsrfBlockedError,
  WebhookUrlValidator,
  type DnsLookup,
} from '../ssrf/webhook-url.validator';

function invokeLookup(
  lookup: ReturnType<typeof createPinnedLookup>,
  hostname: string,
): Promise<
  { address: string; family?: number } | { error: NodeJS.ErrnoException | null }
> {
  return new Promise((resolve) => {
    lookup(hostname, {}, (error, address, family) => {
      if (error) {
        resolve({ error });
      } else {
        resolve({ address: address as string, family });
      }
    });
  });
}

describe('createPinnedLookup', () => {
  it('devolve exatamente o IP público validado', async () => {
    const lookup = createPinnedLookup(async () => [
      { address: '93.184.216.34', family: 4 },
    ]);
    const result = await invokeLookup(lookup, 'example.com');
    expect(result).toEqual({ address: '93.184.216.34', family: 4 });
  });

  it('bloqueia quando o DNS devolve IP privado no momento da conexão', async () => {
    const lookup = createPinnedLookup(async () => [
      { address: '10.0.0.9', family: 4 },
    ]);
    const result = await invokeLookup(lookup, 'example.com');
    expect(result).toHaveProperty('error');
    expect((result as { error: Error }).error).toBeInstanceOf(SsrfBlockedError);
  });

  it('bloqueia se qualquer endereço da resposta for privado', async () => {
    const lookup = createPinnedLookup(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);
    const result = await invokeLookup(lookup, 'example.com');
    expect((result as { error: Error }).error).toBeInstanceOf(SsrfBlockedError);
  });

  it('simula DNS rebinding: cadastro público, conexão privada', async () => {
    let call = 0;
    const rebinding: DnsLookup = async () => {
      call += 1;
      return call === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }];
    };

    const validator = new WebhookUrlValidator(rebinding);
    // Primeira resolução (cadastro) devolve IP público e passa.
    await expect(
      validator.validate('https://example.com/hook'),
    ).resolves.toBeInstanceOf(URL);

    // A conexão re-resolve e agora recebe IP privado, então é bloqueada.
    const lookup = createPinnedLookup(rebinding);
    const result = await invokeLookup(lookup, 'example.com');
    expect((result as { error: Error }).error).toBeInstanceOf(SsrfBlockedError);
  });

  it('resolve vazio vira erro de resolução', async () => {
    const lookup = createPinnedLookup(async () => []);
    const result = await invokeLookup(lookup, 'example.com');
    expect((result as { error: Error }).error).toBeInstanceOf(SsrfBlockedError);
  });
});
