// How HubSpot lead records become unified leads and back, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/leads/guide
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm (default lead properties)
import { Lead, type LeadUpdate } from '@gimble/core';
import type { Outcome } from '@gimble/core/connector';
import { type LeadPerson, nameOf } from './contact.js';
import type { VendorPipeline } from '../vendor/pipeline.js';
import type { VendorRecord } from '../vendor/record.js';
import type { UnifiedProperties } from './fields.js';
import {
  customSent,
  entry,
  instant,
  joinSent,
  metaOf,
  type Properties,
  type Sent,
  text,
  textSent,
  texts,
  type View,
} from './record.js';

/** The lead properties behind unified text fields. `hs_lead_label` is "The current status of the lead". */
const sentProperties = { leadStatus: 'hs_lead_label', ownerId: 'hubspot_owner_id' } as const;
const textProperties = { ...sentProperties, source: 'hs_lead_source' } as const;

/** The lead property that holds "The full name of the lead". */
export const leadName = 'hs_lead_name';

/**
 * The category of the lead's stage, and the time it last changed. HubSpot has no conversion of its own: a lead whose
 * stage is in the category Qualified is one that became business. HubSpot fills both some seconds after a stage changes
 * (seen on 2026-12-26).
 */
const stageCategory = 'hs_pipeline_stage_category_v2';
const stageCategoryAt = 'hs_pipeline_stage_category_last_updated_at';

/** The primary company of the lead, which HubSpot fills in some seconds after it is linked (seen on 2026-12-28). */
const organizationId = 'hs_primary_company_id';
const organizationName = 'hs_associated_company_name';

/** The lead properties that back unified fields, by property name. */
export const leadUnified: UnifiedProperties = {
  [leadName]: 'name',
  ...Object.fromEntries(Object.entries(textProperties).map(([field, name]) => [name, field])),
  [stageCategory]: 'converted',
  [stageCategoryAt]: 'convertedAt',
  [organizationId]: 'convertedOrganizationId',
  [organizationName]: 'organizationName',
  createdate: 'createdAt',
  hs_lastmodifieddate: 'updatedAt',
  hs_object_id: 'id',
};

export const leadPipeline = 'hs_pipeline';
export const leadStage = 'hs_pipeline_stage';

/** The stages of the lead's pipeline that count as converted, in order. HubSpot marks them in their metadata. */
export function convertedStages(every: readonly VendorPipeline[], properties: Properties): readonly string[] {
  const own = every.find(({ id }) => id === properties[leadPipeline]);
  const qualified = (own?.stages ?? []).filter(({ metadata, archived }) => {
    return metadata['leadState'] === 'QUALIFIED' && !archived;
  });
  return qualified.sort((one, other) => one.displayOrder - other.displayOrder).map(({ id }) => id);
}

/** What a lead links to: the person its primary contact is, and the ids of that contact and of its primary deal. */
export interface LeadLinks {
  readonly person?: LeadPerson;
  readonly contactId?: string;
  readonly dealId?: string;
}

const nobody: LeadPerson = { emails: [], phones: [], addresses: [] };

/** Whether the lead is in a qualified stage. */
export const isConverted = (properties: Properties): boolean => text(properties, stageCategory) === 'QUALIFIED';

/** A qualified lead became the records it links to. Before that they are only the ones it is about. */
function conversionOf(properties: Properties, { contactId, dealId }: LeadLinks) {
  if (!isConverted(properties)) return { converted: false };
  return {
    converted: true,
    ...entry('convertedAt', instant(text(properties, stageCategoryAt))),
    ...entry('convertedContactId', contactId),
    ...entry('convertedOrganizationId', text(properties, organizationId)),
    ...entry('convertedDealId', dealId),
  };
}

/** The unified lead of a HubSpot lead record. A contact without a company name gives that of the lead's company. */
export function leadOf(record: VendorRecord, view: View, linked: LeadLinks = {}): Lead {
  const { properties } = record;
  const { person = nobody } = linked;
  return Lead.parse({
    ...metaOf(record, view),
    ...texts(properties, textProperties),
    ...entry('organizationName', text(properties, organizationName)),
    ...person,
    name: text(properties, leadName) ?? nameOf(person, record.id),
    ...conversionOf(properties, linked),
    status: 'active',
  });
}

/** The HubSpot properties to send for the lead itself. The person fields are written to its primary contact. */
export function leadProperties(changes: LeadUpdate, view: View, clear: readonly string[] = []): Outcome<Sent> {
  return joinSent(leadUnified, clear, [
    { ok: true, value: textSent(changes, sentProperties) },
    customSent(changes.customFields, view.settings),
  ]);
}
