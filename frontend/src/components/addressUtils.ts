import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { api } from '../services/api';
import type { Address } from '../types';

export const COUNTRIES = ['EG', 'SA', 'AE', 'KW', 'JO'] as const;
/** ISO 3166-2:EG codes — the backend requires one for Egyptian addresses (store platforms need it). */
export const EG_GOVERNORATES = ['C', 'GZ', 'ALX', 'KB', 'SHR', 'DK', 'GH', 'MNF', 'BH', 'KFS', 'DT', 'PTS', 'IS', 'SUZ', 'FYM', 'BNS', 'MN', 'AST', 'SHG', 'KN', 'LX', 'ASN', 'BA', 'MT', 'WAD', 'SIN', 'JS'] as const;

export function useAddresses() {
  return useQuery({ queryKey: ['addresses'], queryFn: () => api<{ addresses: Address[] }>('/me/addresses').then((r) => r.addresses) });
}

type AddressLike = Pick<Address, 'line1' | 'line2' | 'city' | 'region' | 'regionCode' | 'countryCode'> & Partial<Pick<Address, 'building' | 'floor' | 'apartment' | 'landmark'>>;

/** Address on one line in the reader's language (governorate/country names translated). */
export function formatAddress(t: TFunction, a: AddressLike) {
  const region = a.countryCode === 'EG' && a.regionCode ? t(`governorates.${a.regionCode}` as never) : a.region;
  const country = (COUNTRIES as readonly string[]).includes(a.countryCode) ? t(`countries.${a.countryCode}` as never) : a.countryCode;
  const unit = [a.building && `${t('address.building')} ${a.building}`, a.floor && `${t('address.floor')} ${a.floor}`, a.apartment && `${t('address.apartment')} ${a.apartment}`];
  return [a.line1, ...unit, a.line2, a.city, region, country].filter(Boolean).join(t('common.listSeparator'));
}
