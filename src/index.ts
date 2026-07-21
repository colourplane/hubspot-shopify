import { config } from "./config.js";
import { Logger } from "./logger.js";
import { FileStateStore } from "./state.js";
import { HubSpotClient } from "./hubspot/client.js";
import { CompaniesApi } from "./hubspot/companies.js";
import { ContactsApi } from "./hubspot/contacts.js";
import { AssociationsApi } from "./hubspot/associations.js";
import { ShopifyClient } from "./shopify/client.js";
import { ShopifyCompaniesApi } from "./shopify/companies.js";
import { ShopifyCustomersApi } from "./shopify/customers.js";
import { LoggingEmailNotifier } from "./notify/email.js";
import { runJob1Intake } from "./jobs/job1-intake.js";
import { runJob2ApprovalSync } from "./jobs/job2-approval-sync.js";
import { runJob2bCatalogCompletion } from "./jobs/job2b-catalog-completion.js";
import { runJob3FieldPush, runJob3HourlyDriftCheck } from "./jobs/job3-reconciliation.js";

async function main() {
  const runId = crypto.randomUUID();
  const logger = new Logger(config.logLevel as any, { runId });
  const startedAt = Date.now();

  const hubspotClient = new HubSpotClient();
  const hubspotCompanies = new CompaniesApi(hubspotClient);
  const hubspotContacts = new ContactsApi(hubspotClient);
  const associations = new AssociationsApi(hubspotClient);

  const shopifyClient = new ShopifyClient();
  const shopifyCompanies = new ShopifyCompaniesApi(shopifyClient);
  const shopifyCustomers = new ShopifyCustomersApi(shopifyClient);

  const stateStore = new FileStateStore(config.state.filePath);
  const emailNotifier = new LoggingEmailNotifier(logger);

  logger.info("run_started", { stateFile: config.state.filePath });

  const job1 = await runJob1Intake({
    companies: hubspotCompanies,
    contacts: hubspotContacts,
    associations,
    stateStore,
    logger: logger.child({ job: "job1_intake" }),
  });

  const job2 = await runJob2ApprovalSync({
    hubspotCompanies,
    hubspotContacts,
    associations,
    shopifyCompanies,
    shopifyCustomers,
    logger: logger.child({ job: "job2_approval_sync" }),
  });

  const job2b = await runJob2bCatalogCompletion({
    hubspotCompanies,
    shopifyCompanies,
    logger: logger.child({ job: "job2b_catalog_completion" }),
  });

  const job3FieldPush = await runJob3FieldPush({
    hubspotCompanies,
    shopifyCompanies,
    logger: logger.child({ job: "job3_field_push" }),
  });

  const job3Drift = await runJob3HourlyDriftCheck({
    hubspotCompanies,
    shopifyCompanies,
    stateStore,
    emailNotifier,
    logger: logger.child({ job: "job3_hourly_drift" }),
  });

  logger.info("run_complete", {
    durationMs: Date.now() - startedAt,
    job1,
    job2: { ...job2, errorDetails: job2.errorDetails.length, catalogPendingDetails: job2.catalogPendingDetails.length },
    job2b,
    job3FieldPush,
    job3Drift: { ...job3Drift, discrepancies: job3Drift.discrepancies.length },
  });
}

main().catch((err) => {
  console.error(JSON.stringify({ level: "error", msg: "run_failed", error: String(err?.stack || err) }));
  process.exitCode = 1;
});
