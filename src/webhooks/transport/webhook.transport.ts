import { Inject, Injectable, Logger } from '@nestjs/common';
import { Agent, fetch as undiciFetch } from 'undici';
import {
  DNS_LOOKUP,
  type DnsLookup,
  isPrivateAddress,
  SsrfBlockedError,
} from '../ssrf/webhook-url.validator';

export interface WebhookHttpResponse {
  statusCode: number;
}

/** Boundary around the outbound HTTP call, replaced by a double in tests. */
export abstract class WebhookTransport {
  abstract send(
    url: string,
    body: string,
    headers: Record<string, string>,
  ): Promise<WebhookHttpResponse>;
}

const REQUEST_TIMEOUT_MS = 5_000;

export type PinnedLookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | Array<{ address: string; family: number }>,
  family?: number,
) => void;

export type PinnedLookup = (
  hostname: string,
  options: unknown,
  callback: PinnedLookupCallback,
) => void;

/**
 * Resolves the hostname once and rejects the connection if qualquer endereço
 * resolvido for privado. The connection then uses exactly the validated IP, so
 * a record swapped between validation and connect (DNS rebinding) cannot reach
 * an internal address.
 */
export function createPinnedLookup(resolver: DnsLookup): PinnedLookup {
  return (hostname, _options, callback) => {
    resolver(hostname)
      .then((addresses) => {
        if (!addresses.length) {
          callback(
            new SsrfBlockedError('Não foi possível resolver o host do webhook'),
            '',
          );
          return;
        }
        if (addresses.some((entry) => isPrivateAddress(entry.address))) {
          callback(
            new SsrfBlockedError(
              'Webhook não pode apontar para um endereço privado',
            ),
            '',
          );
          return;
        }
        const first = addresses[0];
        callback(null, first.address, first.family);
      })
      .catch((error: unknown) => {
        callback(
          error instanceof Error
            ? (error as NodeJS.ErrnoException)
            : new SsrfBlockedError(
                'Não foi possível resolver o host do webhook',
              ),
          '',
        );
      });
  };
}

@Injectable()
export class HttpWebhookTransport implements WebhookTransport {
  private readonly logger = new Logger(HttpWebhookTransport.name);

  constructor(@Inject(DNS_LOOKUP) private readonly lookup: DnsLookup) {}

  async send(
    url: string,
    body: string,
    headers: Record<string, string>,
  ): Promise<WebhookHttpResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    timeout.unref?.();

    const dispatcher = new Agent({
      connect: { lookup: createPinnedLookup(this.lookup) },
    });

    try {
      const response = await undiciFetch(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: controller.signal,
        dispatcher,
      });
      return { statusCode: response.status };
    } catch (error: unknown) {
      this.logger.warn(
        `Falha ao entregar webhook para ${url}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    } finally {
      clearTimeout(timeout);
      await dispatcher.close().catch(() => undefined);
    }
  }
}
