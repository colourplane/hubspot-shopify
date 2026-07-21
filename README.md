# HubSpot -> Shopify B2B Wholesale Sync

Standalone, polling (not webhook-driven) sync between HubSpot wholesale Company/Contact
records and Shopify B2B Companies. Designed to be invoked on a schedule (every 15 minutes)
by cron, GitHub Actions, or similar -- see "Scheduling" below.

Talks to both platforms via their direct HTTP APIs (HubSpot CRM API v3, Shopify Admin
GraphQL API) using credentials from environment variables. It does not depend on any
IDE/agent MCP connector -- those aren't available to a script running on a schedule outside
an interactive session.

## Jobs

1. **Job 1 -- Intake & dedupe.** For HubSpot Contacts created/updated since the last
   watermark with no associated Company: match by domain (authoritative) first, else flag a
   fuzzy name match for human review (`name_match_review`) without ever auto-merging, else
   create a new Company (`wholesale_status = New`).
2. **Job 2 -- Approval sync.** For Companies where `wholesale_status = Approved` and
   `shopify_sync_status != Synced`: idempotently find-or-create the Shopify Company +
   primary Location + buyer contact. Stops at `Company Created - Catalog Pending` if
   `shopify_catalog_id` is empty (catalog assignment is a manual ops decision, never
   guessed). Any failure sets `Sync Error` and logs exactly what succeeded so a retry can't
   duplicate work.
3. **Job 2b -- Catalog completion.** For `Company Created - Catalog Pending` records where
   ops has since filled in `shopify_catalog_id`: assigns the catalog and flips to `Synced`.
4. **Job 3 -- Reconciliation.** Every cycle: pushes HubSpot company-name changes to Shopify
   for already-`Synced` companies. Once per hour: compares the Shopify side against HubSpot
   and, on any drift, logs (and would email, see below) a discrepancy report without
   overwriting either side.

## Setup

```bash
npm install
cp .env.example .env   # fill in HUBSPOT_ACCESS_TOKEN, SHOPIFY_STORE_DOMAIN, SHOPIFY_ADMIN_ACCESS_TOKEN
npm run setup:hubspot-properties   # one-time, safe to re-run: creates the custom Company properties
npm run sync                       # runs Job 1 -> 2 -> 2b -> 3 once
```

Required HubSpot custom Company properties (created by the setup script):
`wholesale_status`, `shopify_catalog_id`, `shopify_company_id`,
`shopify_company_location_id`, `shopify_sync_status`, `shopify_last_synced_at`,
`name_match_review`.

## Testing

```bash
npm run typecheck
npm test
```

Unit tests cover the dedupe scoring and all three jobs against mocked HubSpot/Shopify
clients (`test/*.test.ts`). Running the service against a real portal/store additionally
needs live credentials -- see "Running against real test data" below.

## Running against real test data

Job 1 first, then Job 2/2b, then Job 3, exactly as scoped -- run `npm run sync` (which
currently runs everything each invocation) against a sandbox HubSpot portal and a Shopify
dev/test store, and check `.state/sync-state.json` plus the structured log output after
each step. `LOG_LEVEL=debug` gives more detail. Since each job is idempotent, it's safe to
just re-run `npm run sync` repeatedly while iterating.

## Scheduling

Not wired up yet -- confirm which of these you want before deploying:
- **cron** on a persistent host: simplest, and the file-based state store
  (`SYNC_STATE_FILE`) works as-is since the working directory persists between runs.
- **GitHub Actions schedule**: runners are stateless, so `SYNC_STATE_FILE` needs to move to
  something that survives between runs (e.g. `actions/cache`, a small DB row, or an S3/GCS
  object) before this is safe to run there -- otherwise Job 1's watermark and Job 3's hourly
  gate reset on every run.

## Known limitations / things to confirm before production use

- **Email sending is not wired to a real provider.** `EMAIL_SENDING_ENABLED=false` by
  default; discrepancy reports from Job 3's hourly drift check are written to the structured
  log instead of sent. `src/notify/email.ts`'s `EmailNotifier` interface is the single seam
  to implement against SendGrid/SMTP/SES/etc. once one is chosen.
- **Shopify Company has no native `domain` field.** Job 3's per-cycle push therefore only
  pushes company-name changes to Shopify; `domain` is used purely as a HubSpot-side dedupe
  signal in Job 1, not synced onward.
- **Country/state -> Shopify zone code mapping is a small hand-maintained table**
  (`src/addressCodes.ts`), scoped to AU/NZ (this business's actual markets). Anything outside
  that table is left unset (never guessed) and logged -- extend deliberately if a new country
  comes online.
- **"New wholesale application" (Job 1) is gated on an exact HubSpot form GUID.** A contact
  only qualifies for intake if their most recent form conversion
  (`recent_conversion_event_name`) is exactly `d927ae01-113f-4d1a-a80c-8254e17f8284` ("B2B
  Application Form") -- matched by GUID, never by form name, since this portal has
  near-duplicate/clone forms (a cloned copy of the real form, several Facebook lead ad
  variants) that must not trigger intake. Override via `HUBSPOT_WHOLESALE_FORM_GUID` if the
  form is ever recreated with a new GUID. A contact with no associated Company but a
  non-matching (or missing) conversion is correctly skipped, not processed.
- **Job 3's hourly Shopify-side drift check** currently compares company name and existence
  only (the fields confirmed as in-scope for reconciliation). Extending it to address/tax
  fields is possible once those are wired into the create/update paths too.
