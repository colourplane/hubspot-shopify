/**
 * Shopify's CompanyAddressInput wants ISO country codes and region/zone codes; HubSpot's
 * default company/state/country properties are free text. Scoped to AU/NZ only -- this
 * business's actual markets -- so anything else falls through to "log and leave unset"
 * rather than being guessed or defaulted. Extend deliberately if a new market comes online.
 */
export const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  australia: "AU",
  au: "AU",
  "new zealand": "NZ",
  nz: "NZ",
};

export const AU_STATE_NAME_TO_CODE: Record<string, string> = {
  "new south wales": "NSW",
  victoria: "VIC",
  queensland: "QLD",
  "south australia": "SA",
  "western australia": "WA",
  tasmania: "TAS",
  "northern territory": "NT",
  "australian capital territory": "ACT",
};

export function countryNameToCode(country: string | undefined): string | undefined {
  if (!country) return undefined;
  const key = country.trim().toLowerCase();
  if (/^[a-z]{2}$/i.test(country.trim())) return country.trim().toUpperCase();
  return COUNTRY_NAME_TO_CODE[key];
}

export function stateNameToZoneCode(state: string | undefined, countryCode: string | undefined): string | undefined {
  if (!state) return undefined;
  const trimmed = state.trim();
  if (/^[a-z]{2,3}$/i.test(trimmed)) return trimmed.toUpperCase();
  const key = trimmed.toLowerCase();
  if (countryCode === "AU") return AU_STATE_NAME_TO_CODE[key];
  return undefined;
}
