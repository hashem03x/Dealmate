/**
 * Egyptian governorates (ISO 3166-2:EG subdivision codes, without the "EG-" prefix).
 * Shopify uses these codes as `provinceCode`; WooCommerce prefixes them with "EG" (e.g. EGC).
 * Store platforms require a governorate for Egyptian addresses, so it is mandatory for EG.
 */
export const EG_GOVERNORATES = {
  ALX: 'Alexandria',
  ASN: 'Aswan',
  AST: 'Asyut',
  BA: 'Red Sea',
  BH: 'Beheira',
  BNS: 'Beni Suef',
  C: 'Cairo',
  DK: 'Dakahlia',
  DT: 'Damietta',
  FYM: 'Faiyum',
  GH: 'Gharbia',
  GZ: 'Giza',
  IS: 'Ismailia',
  JS: 'South Sinai',
  KB: 'Qalyubia',
  KFS: 'Kafr el-Sheikh',
  KN: 'Qena',
  LX: 'Luxor',
  MN: 'Minya',
  MNF: 'Monufia',
  MT: 'Matrouh',
  PTS: 'Port Said',
  SHG: 'Sohag',
  SHR: 'Al Sharqia',
  SIN: 'North Sinai',
  SUZ: 'Suez',
  WAD: 'New Valley',
};

/** Region codes required per country (only countries where platforms need one). */
export function validRegionCode(countryCode, regionCode) {
  if (countryCode === 'EG') return Boolean(regionCode && EG_GOVERNORATES[regionCode]);
  return true;
}
