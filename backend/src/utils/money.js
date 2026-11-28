/**
 * All money is handled as integer minor units (e.g. piastres for EGP) to avoid floating point drift.
 */
const MINOR_UNIT_DIGITS = { EGP: 2, USD: 2, EUR: 2, SAR: 2, AED: 2, KWD: 3, JPY: 0 };

export const minorDigits = (currency) => MINOR_UNIT_DIGITS[currency] ?? 2;

/** Converts a decimal string ("1500.00") into integer minor units, refusing imprecise input. */
export function toMinor(decimal, currency) {
  const digits = minorDigits(currency);
  const s = String(decimal).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid money amount: ${decimal}`);
  const [int, frac = ''] = s.replace('-', '').split('.');
  if (frac.length > digits && /[1-9]/.test(frac.slice(digits))) {
    throw new Error(`Amount ${decimal} has more precision than ${currency} supports`);
  }
  const minor = Number(int) * 10 ** digits + Number((frac + '0'.repeat(digits)).slice(0, digits) || 0);
  if (!Number.isSafeInteger(minor)) throw new Error('Amount out of range');
  return s.startsWith('-') ? -minor : minor;
}

export function toDecimalString(minor, currency) {
  const digits = minorDigits(currency);
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const int = Math.floor(abs / 10 ** digits);
  const frac = String(abs % 10 ** digits).padStart(digits, '0');
  return `${neg ? '-' : ''}${int}${digits ? '.' + frac : ''}`;
}

export const money = (amount, currency) => ({ amount, currency });
