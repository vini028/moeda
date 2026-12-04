const SCALE = 8;
// Signed so internal SYSTEM accounts can hold negative liability balances
// (e.g. treasury debits on user credits). User-facing DTO values are validated
// as positive before reaching this parser.
const DECIMAL_REGEX = /^(-)?(\d{1,28})(?:\.(\d{1,8}))?$/;

export function parseDecimalToScaledBigInt(value: string): bigint {
  const normalized = value.trim();
  const match = DECIMAL_REGEX.exec(normalized);
  if (!match) {
    throw new Error(`Valor decimal inválido para numeric(36,8): ${value}`);
  }

  const intPart = match[2];
  const fracPart = (match[3] ?? '').padEnd(SCALE, '0');
  const scaled = BigInt(`${intPart}${fracPart}`);
  return match[1] ? -scaled : scaled;
}

export function formatScaledBigIntToDecimal(scaled: bigint): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const str = abs.toString().padStart(SCALE + 1, '0');
  const intPart = str.slice(0, -SCALE);
  const fracPart = str.slice(-SCALE);
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}