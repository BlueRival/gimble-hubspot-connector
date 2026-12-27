// How HubSpot lead records become unified leads and back, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/leads/guide
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm (default lead properties)
import { Lead, type LeadUpdate } from '@gimble/server';
import type { Outcome } from '@gimble/server/connector';
import { nameOf, type Person } from './contact.js';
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

/** The lead properties that back unified fields, by property name. */
export const leadUnified: UnifiedProperties = {
  [leadName]: 'name',
  ...Object.fromEntries(Object.entries(textProperties).map(([field, name]) => [name, field])),
  [stageCategory]: 'converted',
  [stageCategoryAt]: 'convertedAt',
  createdate: 'createdAt',
  hs_lastmodifieddate: 'updatedAt',
  hs_object_id: 'id',
};

const nobody: Person = { emails: [], phones: [], addresses: [] };

const conversionOf = (properties: Properties) =>
  text(properties, stageCategory) === 'QUALIFIED'
    ? { converted: true, ...entry('convertedAt', instant(text(properties, stageCategoryAt))) }
    : { converted: false };

/** The unified lead of a HubSpot lead record, with the person of its primary contact. */
export function leadOf(record: VendorRecord, view: View, person: Person = nobody): Lead {
  const { properties } = record;
  return Lead.parse({
    ...metaOf(record, view),
    ...texts(properties, textProperties),
    ...person,
    name: text(properties, leadName) ?? nameOf(person, record.id),
    ...conversionOf(properties),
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
