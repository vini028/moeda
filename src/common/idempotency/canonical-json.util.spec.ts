import { canonicalJson } from './canonical-json.util';

describe('canonicalJson', () => {
  it('ignora a ordem das chaves do objeto', () => {
    expect(canonicalJson({ b: 2, a: 1, c: 3 })).toBe(
      canonicalJson({ c: 3, a: 1, b: 2 }),
    );
    expect(canonicalJson({ b: 2, a: 1, c: 3 })).toBe('{"a":1,"b":2,"c":3}');
  });

  it('preserva a ordem dos arrays', () => {
    expect(canonicalJson({ items: [3, 1, 2] })).toBe('{"items":[3,1,2]}');
    expect(canonicalJson({ items: [1, 2, 3] })).not.toBe(
      canonicalJson({ items: [3, 2, 1] }),
    );
  });

  it('ignora propriedades undefined dentro e fora de objetos aninhados', () => {
    const missing = undefined;

    expect(canonicalJson({ a: 1, b: missing })).toBe('{"a":1}');
    expect(
      canonicalJson({ outer: { z: 1, y: missing, inner: { b: 2, a: 1 } } }),
    ).toBe('{"outer":{"inner":{"a":1,"b":2},"z":1}}');
  });

  it('ordena chaves recursivamente em objetos aninhados', () => {
    expect(
      canonicalJson({
        z: { beta: 2, alpha: 1 },
        a: [{ delta: 4, gamma: 3 }],
      }),
    ).toBe('{"a":[{"delta":4,"gamma":3}],"z":{"alpha":1,"beta":2}}');
  });

  it('produz a mesma saída para payloads equivalentes', () => {
    const first = {
      amount: '0.00000001',
      meta: { currency: 'STBC', tags: ['a', 'b'] },
      reference: null,
    };
    const second = {
      reference: null,
      meta: { tags: ['a', 'b'], currency: 'STBC' },
      amount: '0.00000001',
    };

    expect(canonicalJson(first)).toBe(canonicalJson(second));
  });
});
