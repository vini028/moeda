const SCALE = 8;
const FACTOR = 10n ** 8n;
const DECIMAL_REGEX = /^(\d{1,28})(?:\.(\d{1,8}))?$/;

export function parseDecimalToScaledBigInt(value: string): bigint {
  const normalized = value.trim();
  const match = DECIMAL_REGEX.exec(normalized);
  if (!match) {
    throw new Error(`Valor decimal inválido para numeric(36,8): ${value}`);
  }

  const intPart = match[1];
  const fracPart = (match[2] ?? '').padEnd(SCALE, '0');
  return BigInt(`${intPart}${fracPart}`);
}

export function formatScaledBigIntToDecimal(scaled: bigint): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const str = abs.toString().padStart(SCALE + 1, '0');
  const intPart = str.slice(0, -SCALE);
  const fracPart = str.slice(-SCALE);
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}