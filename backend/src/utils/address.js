/**
 * Egyptian address conventions: many addresses have no street number or postal code and rely on
 * building / floor / apartment and a nearby landmark. These helpers turn DealMate's structured fields
 * into what store platforms accept (one or two address lines plus a delivery note).
 */

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toLatinDigits = (s) => String(s).replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));

/**
 * Normalises Egyptian mobile numbers to E.164 (+201XXXXXXXXX). Accepts 01XXXXXXXXX, 1XXXXXXXXX,
 * 201XXXXXXXXX, +20…, 0020…, with spaces/dashes and Arabic-Indic digits. Returns null if not a valid
 * Egyptian mobile number (prefixes 010, 011, 012, 015).
 */
export function normalizeEgyptianMobile(input) {
  const digits = toLatinDigits(input).replace(/[^\d+]/g, '').replace(/^\+/, '').replace(/^00/, '');
  const local = digits.startsWith('20') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
  return /^1[0125]\d{8}$/.test(local) ? `+20${local}` : null;
}

/** Second address line for platforms: "Building 12, Floor 3, Apt 5" (labels in English for couriers). */
export function addressLine2(a) {
  return [a.line2, a.building && `Building ${a.building}`, a.floor && `Floor ${a.floor}`, a.apartment && `Apt ${a.apartment}`].filter(Boolean).join(', ') || undefined;
}

/** Delivery note for the merchant: landmark + customer instructions. */
export function deliveryNote(a) {
  return [a.landmark && `Landmark: ${a.landmark}`, a.deliveryNotes && `Notes: ${a.deliveryNotes}`].filter(Boolean).join(' | ') || undefined;
}
