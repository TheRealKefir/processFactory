/**
 * Byte length of json.loads(JSON.stringify(value)) after backend guard_json's
 * json.dumps(..., ensure_ascii=False, default=str, allow_nan=False).encode('utf-8').
 * Work on wire tokens: an integer-looking JS number is parsed as a Python int,
 * so formatting the original Number as a Python float would be incorrect.
 */
export function canonicalJsonBytes(value: unknown): number {
  const compact = JSON.stringify(value);
  if (compact === undefined) throw new TypeError('Значение не имеет представления JSON.');
  let bytes = new TextEncoder().encode(compact).length;
  let quoted = false;
  for (let index = 0; index < compact.length; index += 1) {
    const character = compact[index]!;
    if (quoted) {
      if (character === '\\') {
        // Well-formed JSON.stringify emits surrogate escapes only for unpaired
        // UTF-16 units. Python ensure_ascii=False cannot UTF-8 encode those.
        if (compact[index + 1] === 'u') {
          const code = Number.parseInt(compact.slice(index + 2, index + 6), 16);
          if (code >= 0xd800 && code <= 0xdfff) {
            throw new TypeError('Документ JSON содержит символ, недопустимый в UTF-8.');
          }
        }
        index += 1;
      } else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === ',' || character === ':') bytes += 1;
    else if (character === '-' || character >= '0' && character <= '9') {
      const start = index;
      while (index + 1 < compact.length && /[\d.e+\-]/.test(compact[index + 1]!)) index += 1;
      const token = compact.slice(start, index + 1);
      bytes += pythonWireNumberLength(token) - token.length;
    }
  }
  return bytes;
}

function pythonWireNumberLength(token: string): number {
  const exponentAt = token.indexOf('e');
  if (exponentAt !== -1) {
    // Python always includes the exponent sign and at least two exponent digits.
    return exponentAt + 2 + Math.max(2, token.length - exponentAt - 2);
  }
  const unsigned = token.startsWith('-') ? token.slice(1) : token;
  if (unsigned.startsWith('0.0000')) {
    // JS uses decimal notation down to 1e-6; Python switches below 1e-4.
    // Both shortest representations retain the same significant digits.
    const firstDigit = unsigned.search(/[1-9]/);
    const digits = unsigned.length - firstDigit;
    const coefficient = digits + (digits > 1 ? 1 : 0);
    return (token.startsWith('-') ? 1 : 0) + coefficient + 2 + Math.max(2, String(firstDigit - 1).length);
  }
  return token.length;
}
