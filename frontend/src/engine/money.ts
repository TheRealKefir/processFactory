/** Exact decimal conversion and half-up rounding shared by normalization and finance. */
export type Rational = { numerator: bigint; denominator: bigint };

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/** Rejects negative, nonfinite or unsafe numeric input before decimal conversion. */
export function nonNegative(value: number, path: string): number {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new RangeError(`${path}: требуется конечное неотрицательное безопасное число.`);
  }
  return value;
}

/** Converts a checked integer to Number without silently losing integer precision. */
export function safeNumber(value: bigint, path: string): number {
  if (value > MAX_SAFE || value < -MAX_SAFE) {
    throw new RangeError(`${path}: результат превышает безопасный диапазон чисел.`);
  }
  return Number(value);
}

/** Parses the decimal representation, including scientific notation, without binary multiplication. */
export function decimal(value: number, path: string): Rational {
  nonNegative(value, path);
  const [coefficient = '0', exponent = '0'] = value.toString().toLowerCase().split('e');
  const [whole = '0', fraction = ''] = coefficient.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale >= 0
    ? { numerator: digits, denominator: 10n ** BigInt(scale) }
    : { numerator: digits * 10n ** BigInt(-scale), denominator: 1n };
}

/** Rounds a rational amount half up; the denominator must be positive. */
export function roundedRatio(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError('Знаменатель денежного расчёта должен быть положительным.');
  const magnitude = numerator < 0n ? -numerator : numerator;
  const rounded = (magnitude + denominator / 2n) / denominator;
  return numerator < 0n ? -rounded : rounded;
}

/** Converts an individual ruble rate to safe integer kopecks before any aggregation. */
export function kopecks(value: number, path: string): bigint {
  const amount = decimal(value, path);
  const result = roundedRatio(amount.numerator * 100n, amount.denominator);
  safeNumber(result, path);
  return result;
}

/** Converts a checked kopeck amount to the public ruble representation. */
export function rubles(value: bigint, path: string): number {
  return safeNumber(value, path) / 100;
}
