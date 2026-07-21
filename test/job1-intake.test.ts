import { describe, expect, it, vi } from "vitest";
import { runJob1Intake } from "../src/jobs/job1-intake.js";
import type { CompaniesApi } from "../src/hubspot/companies.js";
import type { ContactsApi } from "../src/hubspot/contacts.js";
import type { AssociationsApi } from "../src/hubspot/associations.js";
import type { FileStateStore } from "../src/state.js";
import { Logger } from "../src/logger.js";
import type { HubSpotContact, HubSpotCompany } from "../src/hubspot/types.js";

function silentLogger() {
  return new Logger("error");
}

function fakeStateStore(initial: { job1Watermark: string | null } = { job1Watermark: null }) {
  let state = { job1Watermark: initial.job1Watermark, lastHourlyDriftCheckAt: null as string | null };
  return {
    load: vi.fn(async () => ({ ...state })),
    save: vi.fn(async (s: any) => {
      state = { ...state, ...s };
    }),
  } as unknown as FileStateStore;
}

function contact(id: string, email?: string, company?: string): HubSpotContact {
  return { id, properties: { email, company } };
}

describe("runJob1Intake", () => {
  it("skips contacts that already have an associated company", async () => {
    const contacts = { wholesaleApplicationsModifiedSince: vi.fn(async () => [contact("1", "a@acme.com", "Acme")]) };
    const associations = {
      getAssociatedCompanyIds: vi.fn(async () => ["999"]),
      associateContactToCompany: vi.fn(),
    };
    const companies = { findByDomain: vi.fn(), create: vi.fn(), update: vi.fn(), findCandidatesByNameToken: vi.fn() };

    const summary = await runJob1Intake({
      companies: companies as unknown as CompaniesApi,
      contacts: contacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      stateStore: fakeStateStore(),
      logger: silentLogger(),
    });

    expect(summary.skippedAlreadyHasCompany).toBe(1);
    expect(associations.associateContactToCompany).not.toHaveBeenCalled();
  });

  it("matches an existing company by domain (authoritative) without creating a new one", async () => {
    const contacts = { wholesaleApplicationsModifiedSince: vi.fn(async () => [contact("1", "a@acme.com", "Acme")]) };
    const associations = {
      getAssociatedCompanyIds: vi.fn(async () => []),
      associateContactToCompany: vi.fn(async () => {}),
    };
    const existingCompany: HubSpotCompany = { id: "42", properties: { name: "Acme", domain: "acme.com" } };
    const companies = {
      findByDomain: vi.fn(async () => [existingCompany]),
      create: vi.fn(),
      update: vi.fn(async () => existingCompany),
      findCandidatesByNameToken: vi.fn(async () => []),
    };

    const summary = await runJob1Intake({
      companies: companies as unknown as CompaniesApi,
      contacts: contacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      stateStore: fakeStateStore(),
      logger: silentLogger(),
    });

    expect(summary.matchedByDomain).toBe(1);
    expect(companies.create).not.toHaveBeenCalled();
    expect(associations.associateContactToCompany).toHaveBeenCalledWith("1", "42");
  });

  it("creates a new company and flags name_match_review when only a fuzzy name match exists", async () => {
    const contacts = { wholesaleApplicationsModifiedSince: vi.fn(async () => [contact("1", "a@newco.com", "Acme Wholesale LLC")]) };
    const associations = {
      getAssociatedCompanyIds: vi.fn(async () => []),
      associateContactToCompany: vi.fn(async () => {}),
    };
    const candidate: HubSpotCompany = { id: "7", properties: { name: "Acme Wholesale Co" } };
    const created: HubSpotCompany = { id: "100", properties: { name: "Acme Wholesale LLC" } };
    const companies = {
      findByDomain: vi.fn(async () => []),
      create: vi.fn(async () => created),
      update: vi.fn(),
      findCandidatesByNameToken: vi.fn(async () => [candidate]),
    };

    const summary = await runJob1Intake({
      companies: companies as unknown as CompaniesApi,
      contacts: contacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      stateStore: fakeStateStore(),
      logger: silentLogger(),
    });

    expect(summary.createdWithNameReview).toBe(1);
    expect(companies.create).toHaveBeenCalledWith(
      expect.objectContaining({ name_match_review: "true", wholesale_status: "New" }),
    );
    expect(associations.associateContactToCompany).toHaveBeenCalledWith("1", "100");
  });

  it("creates a plain new company when there is no domain or name match", async () => {
    const contacts = { wholesaleApplicationsModifiedSince: vi.fn(async () => [contact("1", "a@brandnew.com", "Brand New Co")]) };
    const associations = {
      getAssociatedCompanyIds: vi.fn(async () => []),
      associateContactToCompany: vi.fn(async () => {}),
    };
    const created: HubSpotCompany = { id: "200", properties: { name: "Brand New Co" } };
    const companies = {
      findByDomain: vi.fn(async () => []),
      create: vi.fn(async () => created),
      update: vi.fn(),
      findCandidatesByNameToken: vi.fn(async () => []),
    };

    const summary = await runJob1Intake({
      companies: companies as unknown as CompaniesApi,
      contacts: contacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      stateStore: fakeStateStore(),
      logger: silentLogger(),
    });

    expect(summary.createdNoMatch).toBe(1);
    expect(companies.create).toHaveBeenCalledWith(
      expect.not.objectContaining({ name_match_review: expect.anything() }),
    );
  });

  it("never treats a free-mail domain (gmail.com) as an authoritative dedupe signal", async () => {
    const contacts = { wholesaleApplicationsModifiedSince: vi.fn(async () => [contact("1", "a@gmail.com", "Acme")]) };
    const associations = {
      getAssociatedCompanyIds: vi.fn(async () => []),
      associateContactToCompany: vi.fn(async () => {}),
    };
    const companies = {
      findByDomain: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: "1", properties: {} })),
      update: vi.fn(),
      findCandidatesByNameToken: vi.fn(async () => []),
    };

    await runJob1Intake({
      companies: companies as unknown as CompaniesApi,
      contacts: contacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      stateStore: fakeStateStore(),
      logger: silentLogger(),
    });

    expect(companies.findByDomain).not.toHaveBeenCalled();
    expect(companies.create).toHaveBeenCalledWith(expect.not.objectContaining({ domain: expect.anything() }));
  });

  it("does not advance the watermark when a contact errors, so retry covers it next cycle", async () => {
    const contacts = { wholesaleApplicationsModifiedSince: vi.fn(async () => [contact("1", "a@acme.com", "Acme")]) };
    const associations = {
      getAssociatedCompanyIds: vi.fn(async () => {
        throw new Error("HubSpot API down");
      }),
      associateContactToCompany: vi.fn(),
    };
    const companies = { findByDomain: vi.fn(), create: vi.fn(), update: vi.fn(), findCandidatesByNameToken: vi.fn() };
    const stateStore = fakeStateStore({ job1Watermark: "2026-01-01T00:00:00.000Z" });

    const summary = await runJob1Intake({
      companies: companies as unknown as CompaniesApi,
      contacts: contacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      stateStore,
      logger: silentLogger(),
    });

    expect(summary.errors).toBe(1);
    expect(summary.watermarkAdvanced).toBe(false);
    expect(stateStore.save).not.toHaveBeenCalled();
  });

  it("queries HubSpot for the exact wholesale application form GUID, not a form name", async () => {
    const contacts = { wholesaleApplicationsModifiedSince: vi.fn(async () => []) };
    const associations = { getAssociatedCompanyIds: vi.fn(), associateContactToCompany: vi.fn() };
    const companies = { findByDomain: vi.fn(), create: vi.fn(), update: vi.fn(), findCandidatesByNameToken: vi.fn() };

    await runJob1Intake({
      companies: companies as unknown as CompaniesApi,
      contacts: contacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      stateStore: fakeStateStore(),
      logger: silentLogger(),
      wholesaleFormGuid: "d927ae01-113f-4d1a-a80c-8254e17f8284",
    });

    expect(contacts.wholesaleApplicationsModifiedSince).toHaveBeenCalledWith(
      expect.any(String),
      "d927ae01-113f-4d1a-a80c-8254e17f8284",
    );
  });
});
