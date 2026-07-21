/** Personal/free email domains are never a valid company-dedupe signal -- two unrelated
 *  applicants both using gmail.com must not be treated as the same company. */
export const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com",
  "live.com", "msn.com", "protonmail.com", "gmx.com", "mail.com", "yandex.com",
]);

export function isFreeEmailDomain(domain: string): boolean {
  return FREE_EMAIL_DOMAINS.has(domain.toLowerCase());
}
