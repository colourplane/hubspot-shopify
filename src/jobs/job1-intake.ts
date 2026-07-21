import { CompaniesApi } from "../hubspot/companies.js";
import { ContactsApi } from "../hubspot/contacts.js";
import { AssociationsApi } from "../hubspot/associations.js";
import type { HubSpotContact } from "../hubspot/types.js";
import { domainFromEmail, findBestNameMatch, significantTokens } from "../dedupe.js";
import { isFreeEmailDomain } from "../freemail.js";
import type { FileStateStore } from "../state.js";
import type { Logger } from "../logger.js";
import { config } from "../config.js";

const OVERLAP_BUFFER_MS = 2 * 60 * 1000;
const INITIAL_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export interface Job1Summary {
  processed: number;
  matchedByDomain: number;
  createdNoMatch: number;
  createdWithNameReview: number;
  skippedAlreadyHasCompany: number;
  skippedNoDedupeSignal: number;
  errors: number;
  watermarkAdvanced: boolean;
  newWatermark: string;
}

export async function runJob1Intake(deps: {
  companies: CompaniesApi;
  contacts: ContactsApi;
  associations: AssociationsApi;
  stateStore: FileStateStore;
  logger: Logger;
  now?: () => Date;
  /** Defaults to config.wholesaleApplicationFormGuid ("B2B Application Form"). Overridable
   *  for tests -- never match by form name, only this exact GUID (see contacts.ts). */
  wholesaleFormGuid?: string;
}): Promise<Job1Summary> {
  const { companies, contacts, associations, stateStore, logger } = deps;
  const now = deps.now ?? (() => new Date());
  const wholesaleFormGuid = deps.wholesaleFormGuid ?? config.wholesaleApplicationFormGuid;
  const runStartedAt = now();

  const state = await stateStore.load();
  const watermark = state.job1Watermark ?? new Date(runStartedAt.getTime() - INITIAL_LOOKBACK_MS).toISOString();

  const candidateContacts = await contacts.wholesaleApplicationsModifiedSince(watermark, wholesaleFormGuid);
  logger.info("job1_started", { watermark, wholesaleFormGuid, candidateContactCount: candidateContacts.length });

  const summary: Job1Summary = {
    processed: 0,
    matchedByDomain: 0,
    createdNoMatch: 0,
    createdWithNameReview: 0,
    skippedAlreadyHasCompany: 0,
    skippedNoDedupeSignal: 0,
    errors: 0,
    watermarkAdvanced: false,
    newWatermark: watermark,
  };

  // Guards against creating two companies for the same new domain within a single run,
  // e.g. two applications from the same company submitted in the same 15-minute window.
  const domainsCreatedThisRun = new Map<string, string>();

  for (const contact of candidateContacts) {
    const contactLog = logger.child({ contactId: contact.id, email: contact.properties.email });
    summary.processed += 1;
    try {
      const existingCompanyIds = await associations.getAssociatedCompanyIds(contact.id);
      if (existingCompanyIds.length > 0) {
        summary.skippedAlreadyHasCompany += 1;
        contactLog.info("job1_skip_already_has_company", { companyIds: existingCompanyIds });
        continue;
      }

      const email = contact.properties.email;
      const applicationCompanyName = contact.properties.company;

      if (!email && !applicationCompanyName) {
        summary.skippedNoDedupeSignal += 1;
        contactLog.warn("job1_skip_no_dedupe_signal", {
          reason: "contact has neither email nor company name",
        });
        continue;
      }

      const rawDomain = email ? domainFromEmail(email) : null;
      const usableDomain = rawDomain && !isFreeEmailDomain(rawDomain) ? rawDomain : null;

      let targetCompanyId: string;
      let outcome: "matched_domain" | "created_no_match" | "created_name_review";
      let nameMatchCandidate: { id: string; name: string; score: number } | null = null;

      if (usableDomain && domainsCreatedThisRun.has(usableDomain)) {
        targetCompanyId = domainsCreatedThisRun.get(usableDomain)!;
        outcome = "matched_domain";
      } else if (usableDomain) {
        const domainMatches = await companies.findByDomain(usableDomain);
        if (domainMatches.length > 0) {
          const company = domainMatches[0];
          const updates: Record<string, string> = {};
          if (!company.properties.name && applicationCompanyName) updates.name = applicationCompanyName;
          if (Object.keys(updates).length > 0) {
            await companies.update(company.id, updates);
          }
          targetCompanyId = company.id;
          outcome = "matched_domain";
        } else {
          nameMatchCandidate = applicationCompanyName
            ? await findNameMatchCandidate(companies, applicationCompanyName)
            : null;
          const created = await companies.create({
            name: applicationCompanyName || usableDomain,
            domain: usableDomain,
            wholesale_status: "New",
            ...(nameMatchCandidate ? { name_match_review: "true" as const } : {}),
          });
          domainsCreatedThisRun.set(usableDomain, created.id);
          targetCompanyId = created.id;
          outcome = nameMatchCandidate ? "created_name_review" : "created_no_match";
        }
      } else {
        // No authoritative domain signal (missing email, or a free-mail domain) -- name is a
        // secondary signal only, so we still create rather than risk merging into the wrong
        // company. See dedupe.ts NAME_MATCH_REVIEW_THRESHOLD.
        nameMatchCandidate = applicationCompanyName
          ? await findNameMatchCandidate(companies, applicationCompanyName)
          : null;
        const created = await companies.create({
          name: applicationCompanyName || `Unknown company (contact ${contact.id})`,
          wholesale_status: "New",
          ...(nameMatchCandidate ? { name_match_review: "true" as const } : {}),
        });
        targetCompanyId = created.id;
        outcome = nameMatchCandidate ? "created_name_review" : "created_no_match";
      }

      await associations.associateContactToCompany(contact.id, targetCompanyId);

      if (outcome === "matched_domain") summary.matchedByDomain += 1;
      else if (outcome === "created_no_match") summary.createdNoMatch += 1;
      else summary.createdWithNameReview += 1;

      contactLog.info("job1_processed", {
        outcome,
        companyId: targetCompanyId,
        ...(nameMatchCandidate
          ? {
              nameMatchCandidateId: nameMatchCandidate.id,
              nameMatchCandidateName: nameMatchCandidate.name,
              nameMatchScore: Number(nameMatchCandidate.score.toFixed(3)),
            }
          : {}),
      });
    } catch (err: any) {
      summary.errors += 1;
      contactLog.error("job1_error", { error: String(err?.stack || err) });
    }
  }

  // Only advance the watermark on a clean run. Contacts that errored stay inside the search
  // window (and are cheap to re-check -- "already has company" short-circuits anything that
  // actually succeeded before failing later) so a retry next cycle can't skip real work.
  if (summary.errors === 0) {
    summary.newWatermark = new Date(runStartedAt.getTime() - OVERLAP_BUFFER_MS).toISOString();
    summary.watermarkAdvanced = true;
    await stateStore.save({ ...state, job1Watermark: summary.newWatermark });
  }

  logger.info("job1_complete", { ...summary });
  return summary;
}

async function findNameMatchCandidate(
  companies: CompaniesApi,
  applicationCompanyName: string,
): Promise<{ id: string; name: string; score: number } | null> {
  const tokens = significantTokens(applicationCompanyName);
  if (tokens.length === 0) return null;

  const seen = new Map<string, { id: string; name: string }>();
  for (const token of tokens) {
    const candidates = await companies.findCandidatesByNameToken(token);
    for (const c of candidates) {
      if (c.properties.name) seen.set(c.id, { id: c.id, name: c.properties.name });
    }
  }

  return findBestNameMatch(applicationCompanyName, [...seen.values()]);
}

export type { HubSpotContact };
