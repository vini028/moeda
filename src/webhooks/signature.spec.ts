import { createHmac } from 'node:crypto';
import { signWebhookPayload } from './signature';

describe('signWebhookPayload', () => {
  it('usa o formato t=<timestamp>,v1=<hmac hex>', () => {
    const expected = createHmac('sha256', 'segredo')
      .update('1700000000.{"a":1}')
      .digest('hex');
    expect(signWebhookPayload('segredo', '1700000000', '{"a":1}')).toBe(
      `t=1700000000,v1=${expected}`,
    );
  });

  it('a assinatura é recalculável a partir do segredo, timestamp e corpo', () => {
    const secret = 'whsec_teste';
    const timestamp = '1700000001';
    const body = JSON.stringify({ amount: '0.00000001' });
    const signature = signWebhookPayload(secret, timestamp, body);
    const recalculated = createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');
    expect(signature).toBe(`t=${timestamp},v1=${recalculated}`);
  });

  it('muda quando o corpo muda', () => {
    expect(signWebhookPayload('s', '1', '{"a":1}')).not.toBe(
      signWebhookPayload('s', '1', '{"a":2}'),
    );
  });
});
