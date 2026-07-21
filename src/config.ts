import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optional(name: string, fallback: string): string {
  const value = process.env[name];
  return value && value.trim() !== "" ? value : fallback;
}

/**
 * Each section is a lazy getter so importing config.ts (or a module that transitively imports
 * it, e.g. for its logger/reconciliation constants) never throws on its own -- only actually
 * reading config.hubspot/config.shopify requires those credentials to be present. This keeps
 * unit tests and scripts that only need one section (or none) working without a full .env.
 */
export const config = {
  get hubspot() {
    return {
      accessToken: required("HUBSPOT_ACCESS_TOKEN"),
      apiBaseUrl: optional("HUBSPOT_API_BASE_URL", "https://api.hubapi.com"),
    };
  },
  // "B2B Application Form" (native HubSpot form). Job 1 only treats a contact as a new
  // wholesale application if their most recent form conversion is this exact GUID -- this
  // portal has near-duplicate/clone forms (a cloned copy, several Facebook lead ad variants)
  // whose names could otherwise collide with the real one. Kept separate from `hubspot`
  // above (which requires a live access token) so it's readable without credentials.
  get wholesaleApplicationFormGuid() {
    return optional("HUBSPOT_WHOLESALE_FORM_GUID", "d927ae01-113f-4d1a-a80c-8254e17f8284");
  },
  get shopify() {
    return {
      storeDomain: required("SHOPIFY_STORE_DOMAIN"),
      accessToken: required("SHOPIFY_ADMIN_ACCESS_TOKEN"),
      apiVersion: optional("SHOPIFY_API_VERSION", "2026-07"),
    };
  },
  get state() {
    return {
      filePath: optional("SYNC_STATE_FILE", "./.state/sync-state.json"),
    };
  },
  get reconciliation() {
    return {
      alertEmail: optional("RECONCILE_ALERT_EMAIL", "jess@colourplane.world"),
      emailSendingEnabled: optional("EMAIL_SENDING_ENABLED", "false") === "true",
      hourlyDriftIntervalMs: 60 * 60 * 1000,
    };
  },
  get logLevel() {
    return optional("LOG_LEVEL", "info");
  },
};
