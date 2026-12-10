import { createHash } from 'node:crypto';
import { deterministicJobId } from './job-id.util';

describe('deterministicJobId', () => {
  it('é sha256 hex puro de queue|eventType|aggregateId|dedupeKey', () => {
    const id = deterministicJobId(
      'mint-settlement',
      'mint.completed',
      'agg-1',
      'agg-1',
    );
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(id).toBe(
      createHash('sha256')
        .update('mint-settlement|mint.completed|agg-1|agg-1')
        .digest('hex'),
    );
  });

  it('não contém ":" (o BullMQ rejeita ids customizados com dois-pontos)', () => {
    expect(deterministicJobId('q', 'e', 'a', 'd')).not.toContain(':');
  });

  it('difere quando muda qualquer componente', () => {
    expect(deterministicJobId('q', 'e', 'a', 'd')).not.toBe(
      deterministicJobId('q', 'e', 'a', 'd2'),
    );
    expect(deterministicJobId('q', 'e', 'a', 'd')).not.toBe(
      deterministicJobId('q', 'e', 'a2', 'd'),
    );
  });

  it('é estável para o mesmo evento (republicação não duplica)', () => {
    expect(deterministicJobId('q', 'e', 'a', 'd')).toBe(
      deterministicJobId('q', 'e', 'a', 'd'),
    );
  });

  it('valor fracionário serializa como string, sem bigint', () => {
    const payload = { amount: '0.00000001', currency: 'STBC' };
    const json = JSON.stringify({
      jobId: deterministicJobId('q', 'e', 'a', 'd'),
      payload,
    });
    expect(json).toContain('0.00000001');
    expect(() => JSON.parse(json)).not.toThrow();
  });
});
