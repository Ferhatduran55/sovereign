/** Geometry-only tax attribution shared by the simulation and the UI. */
import type { ProvinceGeo } from '../types/world';

/**
 * Resolve a settled province to the city that administers its tax.
 *
 * Wilderness has a generated nearest-city `hubCity` for navigation, but that does not make it taxable:
 * empty land must never create income or a treasury caravan. Villages and castles use their generated
 * hub; cities always administer themselves. A stale or invalid hub is deliberately unattributed.
 */
export function taxCityForProvince(provinces: readonly ProvinceGeo[], provinceId: number): number {
  const province = provinces[provinceId];
  if (!province || province.settlement === 'none') return -1;
  const cityId = province.settlement === 'city' ? province.id : province.hubCity;
  const city = provinces[cityId];
  return city?.settlement === 'city' ? cityId : -1;
}
