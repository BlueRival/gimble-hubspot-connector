// Deleted records, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/get-companies
// HubSpot lists archived records with `archived=true`, each with `archivedAt`. It has no filter on that time and does
// not say in what order the records come, so every archived record is read and the time is checked here.
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide (merges)
// A merge makes a record with a new id. The archived list does not hold the old ids: the new record has them, in
// hs_merged_object_ids (seen on an account on 2026-12-24).
import { DeletedRecord, type Page } from '@gimble/server';
import { type CallContext, decodeCursor, encodeCursor, type Outcome } from '@gimble/server/connector';
import { z } from 'zod';
import { classify } from './classify.js';
import { maxSearchPage, syncPage, type Sync } from './search.js';
import { RecordPage, type VendorRecord } from './vendor/record.js';

/** The most records HubSpot returns on one page of a list. */
const maxPage = 100;

export interface Deleted {
  readonly url: string;
  readonly operation: string;
  /** The search for records that others were merged into. Absent for an object HubSpot does not merge. */
  readonly merged?: Pick<Sync, 'url' | 'operation' | 'modifiedProperty'>;
}

const mergedIds = 'hs_merged_object_ids';

/** The archived records come first, then the merged ones. */
const Position = z.union([
  z.strictObject({ archived: z.string().min(1).exactOptional() }),
  z.strictObject({ merged: z.string() }),
]);
type Position = z.infer<typeof Position>;

interface Query {
  readonly since: string;
  readonly cursor?: string | undefined;
}

/** The record as a deletion, with its time when HubSpot gives one that can be read. */
function deletionOf({ id, archivedAt }: VendorRecord): { readonly record: DeletedRecord; readonly at: number } {
  const at = Date.parse(archivedAt ?? '');
  if (!Number.isFinite(at)) return { record: DeletedRecord.parse({ id }), at };
  return { record: DeletedRecord.parse({ id, deletedAt: new Date(at).toISOString() }), at };
}

/** The records that became a part of this one. In some accounts the record itself keeps its id and is one of them. */
function mergedOf({ id, properties }: VendorRecord): readonly DeletedRecord[] {
  const ids = (properties[mergedIds] ?? '').split(';').filter((gone) => gone !== '' && gone !== id);
  return ids.map((gone) => DeletedRecord.parse({ id: gone, mergedInto: id }));
}

const pageWith = (items: readonly DeletedRecord[], next: Position | undefined): Outcome<Page<DeletedRecord>> => ({
  ok: true,
  value: { items, ...(next === undefined ? {} : { nextCursor: encodeCursor(next) }) },
});

/**
 * One page of the records merged into one that changed at or after `since`. HubSpot does not give the time of a merge,
 * so an earlier merge comes again when the record that is left changes.
 */
async function mergedPage(ctx: CallContext, merged: NonNullable<Deleted['merged']>, { since, cursor }: Query) {
  const only = { propertyName: mergedIds, operator: 'HAS_PROPERTY' } as const;
  const sync = { ...merged, only, properties: [mergedIds], limit: maxSearchPage };
  const got = await syncPage(ctx, sync, { modifiedSince: since, cursor });
  if (!got.ok) return got;
  const { items, nextCursor } = got.value;
  return pageWith(items.flatMap(mergedOf), nextCursor === undefined ? undefined : { merged: nextCursor });
}

/** One page of the archived records. One without a readable time is kept, because a host could never learn of it. */
async function archivedPage(ctx: CallContext, target: Deleted, { since, cursor }: Query) {
  const query = {
    archived: 'true',
    limit: String(maxPage),
    properties: 'hs_object_id',
    ...(cursor === undefined ? {} : { after: cursor }),
  };
  const sent = { method: 'GET', url: target.url, operation: target.operation, retrySafe: true, auth: 'grant' } as const;
  const got = await ctx.http.json({ ...sent, query }, RecordPage, classify);
  if (!got.ok) return got;
  const from = Date.parse(since);
  const deletions = got.value.value.results.map(deletionOf);
  const items = deletions.filter(({ at }) => !Number.isFinite(at) || at >= from).map(({ record }) => record);
  const next = got.value.value.paging?.next?.after;
  if (next !== undefined) return pageWith(items, { archived: next });
  return pageWith(items, target.merged === undefined ? undefined : { merged: '' });
}

/** One page of the records deleted or merged at or after `since`. A page can be empty and still have a next one. */
export async function deletedPage(
  ctx: CallContext,
  target: Deleted,
  { since, cursor }: Query,
): Promise<Outcome<Page<DeletedRecord>>> {
  const position = cursor === undefined ? ({ ok: true, value: {} } as const) : decodeCursor(cursor, Position);
  if (!position.ok) return position;
  const at: Position = position.value;
  if ('merged' in at && target.merged !== undefined)
    return mergedPage(ctx, target.merged, { since, cursor: at.merged === '' ? undefined : at.merged });
  return archivedPage(ctx, target, { since, cursor: 'archived' in at ? at.archived : undefined });
}
