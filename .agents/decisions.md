# Decisions about HubSpot

What this connector does where HubSpot leaves a choice, and what is not settled yet. "The contract", "the spec" and section
numbers without a file name mean the documents in https://github.com/BlueRival/gimble/tree/main/.agents.

- Notes: `vendors/hubspot.md`.
- API: the date-versioned paths (`/crm/objects/2026-09/...`, `/crm/properties/2026-09/...`,
  `/crm/pipelines/2026-09/...`), version pinned in one constant. The older `v3` and `v4` paths are not used.
- Sign-in: two methods. A connector with a client id and secret offers both, and without them only `key`.
  - `oauth` for an app many accounts install. HubSpot sends `state` back to the return address, and `error` with
    `error_description` when something is wrong (both stated on its OAuth page, read on 2026-12-30). Authorize at `app.hubspot.com`, tokens at
    `api.hubspot.com/oauth/2026-09/token` (form body). Access tokens last 30 minutes. The vendor says a `401` is not a
    reliable sign of expiry, so core's refresh before expiry is the main path and the `401` retry is the fallback.
    `pkce: true`: the docs do not mention it, but a sign-in with a challenge was refused without its answer
    (`BAD_CODE_VERIFIER`) and taken with it (2026-12-26). Whatever refresh token comes back is kept.
    A renewal gave the same refresh token back (seen on 2026-12-26); the docs do not promise it.
    Revoke endpoint exists.
  - `key` for a private app's static token or a service key: the host connecting its own account. The sign-in calls the
    account details endpoint.
  - Default scopes: `oauth`, read and write of `crm.objects.companies`, `crm.objects.contacts` and `crm.objects.deals`,
    `crm.objects.owners.read`, `sales-email-read`, and read and write of `crm.objects.leads` as optional scopes. The reference
    lists the companies scopes as enough for contacts, deals and leads, and with a service key they are. The token of an
    app that had only them got 403 for the records and properties of contacts, deals and leads and for the deal
    pipelines, and 200 for organizations, notes, tasks, calls and meetings (settled 2026-12-26). HubSpot refuses the
    installation in an account that lacks a required scope and drops an optional one, and only Sales Hub Professional and
    Enterprise have leads. The owners endpoints accept only the owners scope among those an app would hold. Emails, their properties included, need `sales-email-read`: a
    key without it got 403 for both, and 200 for every other object (settled 2026-12-23). A new object adds its scope here only when none of these is
    accepted.
- One account per sign-in. `tenant.tenantId` is `portalId` from account details, read after every sign-in, so both
  methods take it from the same place. `TenantSettings` from account details: `companyCurrency`,
  `additionalCurrencies` (multi-currency when non-empty), `timeZone`.
- allowedHosts: `api.hubapi.com`, `api.hubspot.com`. `apiBase` is `https://api.hubapi.com`.
- Objects:
  - user: owners (`/crm/owners/2026-09`), read only. `User.id` is the owner id, because records reference owners by
    owner id (`hubspot_owner_id`), not by user id. Deactivated owners come from `archived=true`: `list` with
    `includeArchived` reads them after the active owners, and `get` looks there when no active owner has the id.
    Queue owners are left out, so a page can hold fewer users than asked for. Pages are at most 100, the documented
    default, because no maximum is stated. `name` is first and last name, else the email, else the id. Search: email
    only, on the owners `email` filter with the normalized address, then the normalized `email` compared. No changes
    since a time and no custom fields: owners have no properties.
  - Queue owners: each object with `hubspot_owner_id` (organization, contact, note, task, call, meeting, email) gets one more
    field definition, key `owner_queue`, type `enum`, read only, not custom, with the account's active queues as options
    (key: the owner id; label: first and last name joined, else the id). The field loader reads them from the owners
    list, all pages, each time it loads the properties, so they are cached and refreshed with the definitions. A record
    whose `hubspot_owner_id` is one of those options has no `ownerId`, and `customFields.owner_queue` holds the queue's
    id. The field is never asked for as a property. An account with its own property named `owner_queue` gets no queue
    field, and its queues show as `ownerId`. A queue made after the definitions were loaded shows as `ownerId` until
    they are loaded again.
  - organization: `type` is always `company`, the one kind this connector gives. `companies`. `name` falls back to the domain, then the id, when the record has none.
    `parentOrganizationId` (`hs_parent_company_id`) is written as the association
    "Child to parent company" (type id 14); an update gives it back as written, because the property can lag behind. `emails`
    is not readable: an organization has no email property. One phone (`phone`) and one address (the seven address
    properties); a write with more is `validation_failed`, an empty list empties them, and a written address replaces
    all seven properties. `status` is always `active`; archived organizations are not listed. Revenue in a currency other
    than the account's is `validation_failed`.
  - contact: `contacts`. `name` is the first and last name, else the email, else the id; it is read only. Emails:
    `email` is the primary one and `hs_additional_emails` the others, all of kind `other`. A written list always sets
    both, because HubSpot can keep the old primary address as an additional one when only `email` changes (settled
    2026-12-24); an address with a semicolon is `validation_failed`. An empty list takes two writes, because HubSpot
    refuses to empty `email` while there are others. Phones: `phone`
    is `work` and primary, `mobilephone` is `mobile`, `fax` is `fax`; a written list sets all three and empties the
    kinds it leaves out, and a second number of one kind, or another kind, is `validation_failed`. One address
    (`address`, `city`, `state`, `zip`, `country`), as for organizations. `organizationId` is the primary organization association
    (category `HUBSPOT_DEFINED`, type 1), from one batch association read per page (v4 `batch/read`,
    `contacts` to `companies`); a contact with no primary organization has none. Clearing it
    takes that type away; when the organization is the only one linked, the link itself is removed, because HubSpot marks the
    only organization as primary again within a second (settled 2026-12-24, the same for deals). Create does not read it, so a create that
    worked is never reported as failed. `birthday` is `date_of_birth`, which is
    free text in HubSpot: it is read only when it holds a date such as `1990-05-17`.
  - lead: `leads`, a separate object that HubSpot creates only with an association to an existing contact. `name` is
    `hs_lead_name`, read only, else the contact's name, else the id; `leadStatus` is `hs_lead_label`. The person
    fields (`firstName`, `lastName`, `title`, `emails`, `phones`, `addresses`) live on the lead's primary contact
    (category `HUBSPOT_DEFINED`, type 578) and follow the contact rules; they are read with one batch association
    read and one contacts `batch/read` per 100 contacts per page. Create makes the contact, then the lead with
    `hs_lead_name` set to the contact's name and associated to it as primary contact; if the lead is refused, the
    failure's `partial` names the contact. Update writes the person fields to the primary contact, then the lead's
    own fields to the lead, or reads the lead back when none changed; a lead with no primary contact is
    `not_found`. Search is by name, `hs_lead_name` `EQ`, and by the email and phone of the contact. `ownerId` is
    `hubspot_owner_id`, written on create only: HubSpot takes a later change and drops it within seconds, unless the
    lead's contact has that owner (settled 2026-12-24). A lead made without an owner gets that of its contact some
    seconds later. `source` is `hs_lead_source`, set by HubSpot. `organizationName` and `website` are
    the contact's own `company` and `website`, which HubSpot keeps apart from the linked organization. A contact without a
    `company` gives the lead's `hs_associated_company_name`, the name of its primary organization, so `organizationName` cannot be
    cleared. `converted` is true while `hs_pipeline_stage_category_v2` is
    `QUALIFIED`, and `convertedAt` is `hs_pipeline_stage_category_last_updated_at`; both follow a change of the stage
    within seconds, in both directions (settled 2026-12-26). While `converted` is true,
    `convertedContactId` is the primary contact, `convertedOrganizationId` is `hs_primary_company_id`, which HubSpot fills
    some seconds after the link is made, and `convertedDealId` is the primary deal (type 582), read for converted leads
    only (settled 2026-12-28). `convert` has no call of its own, so it is made of
    several (settled 2026-12-28). It reads and checks all it can first: the stage, which is the first one of the lead's pipeline with
    `leadState` `QUALIFIED` in its metadata (`rejected` when there is none, `conflict` when the lead is in one), the place
    of the deal, the primary contact and the organization. Then it makes the organization, links it to the lead (type 580) and, when the contact has no
    primary organization, to the contact (type 1), makes the deal with its contact and organization, links it to the lead (type
    582), and moves the lead last, so that a lead shows as converted only when the rest is there. A failure names the
    organization and the deal it made in `partial`. The contact is always the lead's own, and another one is `unsupported`:
    HubSpot deleted each lead that got another primary contact, within seconds (3 of 3). Another primary organization did not do that.
    An organization to create is the one the lead links to, else one made from the contact's `company` and `website`;
    without a `company` it is `validation_failed`. `ownerId` goes to the organization and the deal that are made. An app needs the leads scopes (see Default scopes).
  - deal: `deals`. `dealname` is `name`, `amount` is `amount`, `pipeline` and `dealstage` are `pipelineId` and `stageId`,
    `hubspot_owner_id` is `ownerId`. `organizationId` is the primary organization (type id 5) and `contactIds` every contact (type
    id 3), read from associations. `closedate` is a moment:
    `closeDate` is its day in the time zone of the account, and a write sends noon of that day there. `closedAt` is the
    same moment on a won or lost deal. `outcome` is that of the deal's stage, so each page of deals also reads the
    pipelines; a stage the account no longer has reads as `open`, and a deal without a stage has the stage id `none`. A
    create without a stage goes to the first open stage of its pipeline, and a write that moves a deal sends both the
    pipeline and the stage. `deal_currency_code` is not in the vendor's reference, so it is used only when it is among
    the account's field definitions; without it, an account with several currencies reads amounts without a currency,
    and a write in another currency than the account's is `validation_failed`. `lostReason` is
    `closed_lost_reason`, which HubSpot keeps on a deal in any stage. `probability` is `hs_deal_stage_probability`, from 0
    to 1, times 100: HubSpot sets it to that of the stage when a deal moves and the write does not give it, and puts it
    back to that when it is emptied, so it is not clearable. HubSpot does this a moment after
    the write, over a value written in between, so a write that puts a deal in a stage and gives no probability sends
    that of the stage; an update reads the deal first, and leaves it out when the deal is in the stage already. A won or lost deal always
    has the probability of its stage, whatever is written (16 of 16), so that is what is sent. HubSpot also
    replaces a probability of 0 that comes with the move of a lost deal, when the deal had another one before, so that 0
    is sent in a second write. `source`
    is `hs_analytics_source` ("Original Traffic Source"), read only: HubSpot marks it writable and keeps a value written
    later, but empties one sent with a new deal within two seconds (settled 2026-12-28). Search is by name, `dealname` `EQ`.
  - Links in an update (`relink.ts`): the fields are written first, or the record is read when there are none, so a
    missing record is `not_found` before any link changes. Then the associations of the record are read and changed, and
    the record is read again. For links to many (a deal's contacts, an activity's `links`) the missing ones are made
    with `batch/create` and the others removed with `batch/archive`; those that stay keep their labels. For one primary
    record (a contact's or deal's organization, an organization's parent) the mark is taken from the old one with
    `batch/labels/archive`, which leaves it linked, and given to the new one together with the labels it has, because
    `batch/create` replaces the labels of an existing association. A `207` with errors is `validation_failed`. A failure
    part way has no `partial`, which names created records only; the same update sent again finishes the change.
  - pipeline: the Pipelines API for deals (`0-3`), one answer without pages. A stage's `probability` is
    `metadata.probability` times 100. `1.0` is won and `0.0` is lost, as the pipelines guide says; a stage whose
    `metadata.isClosed` is `false` is open. The default pipeline is the one with the id `default`, else the first.
  - task, call, meeting, note, email: the five engagement objects, one to one. Links to records are associations created
    with the record (the documented default association type ids per pair). A create sets the time of the activity
    (`hs_timestamp`) to the handle's clock, except for a task, where it is the due time, a call, where it is the call's
    `at`, a meeting, where it is the start, and an email, where it is the email's `at`, and returns the links it sent
    without reading them back. Links are read with one batch association read per linked object, all pages, in paths
    that use object type ids (`0-1` contacts, `0-2` organizations, `0-3` deals, `0-136` leads). Leads exist only on some
    plans, so `narrow` asks for one lead: when HubSpot refuses, the connection has no leads, and `maxLinks.lead` is 0 on notes, tasks, calls,
    meetings and emails. A read of the links to leads that is refused for a missing permission counts as no links. `narrow` also asks for one email: a key without
    `sales-email-read` gets 403, and the connection then has no emails. No engagement
    has a search field, so none has `search`.
  - Bodies of notes, tasks, calls and meetings (core's `fields/html.ts`): HubSpot keeps HTML (settled 2026-12-24: `a < b` came back
    as `a &lt; b`). `body` is sent with `&`, `<` and `>` escaped and new lines as `<br>`. It is read with the tags taken
    out, a new line where a block, a list item or a `<br>` ends, and the characters decoded. `bodyHtml` is the property as
    HubSpot gives it, read only.
  - note: `hs_note_body` is `body`; `subject` is not declared. Links to contacts, organizations, deals and leads (type ids 202, 190, 214, 855).
  - task: `tasks` (`0-27`). `hs_task_subject` is `subject`, `hs_task_body` is `body`, `hubspot_owner_id` is
    `ownerId`. `hs_timestamp` is `due`, always an `instant`: HubSpot keeps a moment, so `dueKinds` is `instant`
    and core refuses a `date` due, and `due` is required on create because `hs_timestamp` is. `subject` is not clearable: HubSpot refuses a
    task without one. `hs_task_status` is
    `taskStatus`, its options read from the property; `done` is true when the status is `COMPLETED`. A write that
    names `taskStatus` sends it, and is `validation_failed` when `done` disagrees with it; one that names only `done`
    sends `COMPLETED` or `NOT_STARTED`. `hs_task_priority` `LOW`, `MEDIUM`, `HIGH` are `low`, `normal`, `high`; any
    other value is left out. `hs_task_type` and the other task properties are custom fields of the account.
    `completedAt` is `hs_task_completion_date`, set by HubSpot. Links to contacts, organizations, deals and leads (type ids 204, 192, 216, 647).
  - call: `calls` (`0-48`). `hs_call_title` is `subject`, `hs_call_body` is `body`, `hubspot_owner_id` is `ownerId`,
    `hs_timestamp` is `at` (required on create, not clearable), `hs_call_direction` `INBOUND`, `OUTBOUND` is
    `direction`, `hs_call_duration` (milliseconds) is `durationSeconds`, rounded, and `hs_call_disposition` is
    `outcome`, the key of one of the account's outcomes, which the field definition lists. `phone` is the other
    party's number: `hs_call_to_number` on an outbound call, `hs_call_from_number` on an inbound one, and not read when
    the direction is unknown. The direction says which property to send, so an update with only one of `phone`
    and `direction` reads the call for the other. A create with `phone` and no `direction`, or an update of a call that
    has none, is `validation_failed`. `phone` is not clearable: HubSpot keeps both numbers. `direction` is not either:
    HubSpot takes the empty value and keeps the old one. `hs_call_status` and the other
    call properties are custom fields of the account. Links to contacts,
    organizations, deals and leads (type ids 194, 182, 206, 597).
  - meeting: `meetings` (`0-47`). It has no `listDeleted`: HubSpot answers 400, "Paging through deleted objects is
    not yet supported for object type 0-47" (settled 2026-12-23). `hs_meeting_title` is `subject`, `hs_meeting_body` is `body`, `hubspot_owner_id` is
    `ownerId`, `hs_meeting_location` is `location`. `hs_meeting_start_time` is `startAt`, and a write sends it as
    `hs_timestamp` too, because the docs ask for the two to match; a read with no start time uses `hs_timestamp`, then
    the creation time. `hs_meeting_end_time` is `endAt`; a read with no end time uses the start. `subject`, `ownerId`
    and `startAt` are required on create because the docs mark their properties required, and `endAt` because the
    unified model requires it; none of the four is clearable. HubSpot has no all-day property, so
    `allDay` is listed unreadable and never writable: a read gives `false`, and core lets a write through only with that
    value. `attendees` are the users in `hs_attendee_owner_ids` and every linked contact, because the read-only
    `hs_all_attendee_emails` lists both (settled 2026-12-28). A contact who attends is written as a link: `attendees`
    alone replaces the linked contacts, and with `links` they are added to them. An attendee without a user or a
    contact, or with an answer, is `validation_failed`: `hs_guest_emails` is read-only. `hs_meeting_outcome` and the other meeting properties are custom
    fields of the account. Links to contacts, organizations, deals and leads (type
    ids 200, 188, 212, 601).
  - email: `emails` (`0-49`). `hs_email_subject` is `subject`, `hs_email_text` is `body`, `hs_email_html` is
    `bodyHtml`, `hubspot_owner_id` is `ownerId`, `hs_timestamp` is `at` (required on create, not clearable).
    `hs_email_direction` `EMAIL` is `outbound` and `INCOMING_EMAIL` is `inbound`; `FORWARDED_EMAIL` and any other value
    are not read. `direction` is not clearable: HubSpot refuses an email without one. `from`, `to` and `cc` are `create_only` and not clearable: the docs set them through the one
    `hs_email_headers` value (`from`, `to`, `cc`, `bcc`, each address an object with `email`), which a write sends whole
    when any of the three is given. `from` is read from `hs_email_from_email`. `to` and `cc` are read from
    `hs_email_to_email` and `hs_email_cc_email`, which join the addresses with semicolons, in lower case and each once
    (settled 2026-12-24). The field definitions name `hs_email_headers` as backing `from`, and the two recipient
    properties as writable although HubSpot marks them read-only, because it works them out from the headers and core
    makes a field whose backing properties are all read-only unwritable. `hs_email_status` and the other email properties are custom fields of
    the account. Links to contacts, organizations, deals and leads (type ids 198, 186, 210, 599). The
    vendor's list of association types has none from an email to a lead; the account names 599, and a link was made with
    the email, read, removed and made again (settled 2026-12-28).
  - Requests ask for every property key of the object from the field cache, because the vendor returns only a default
    set otherwise.
- Sync: no modified-since list parameter. `list` with `modifiedSince` uses search filtered on the last-modified
  property (`GTE`, epoch milliseconds), sorted ascending, 200 per page. Search returns at most 10,000 results per query,
  so the connector's cursor keeps the query's start time and the vendor's paging position, and before a page would pass
  the 10,000 mark it starts a new query from the last record's time of change. Records changed at that instant come
  again; the host upserts by id. If every record of a query changed at the same millisecond, the query cannot move on
  and the vendor refuses the page past 10,000 (unsettled whether that can happen). Search lags behind
  writes, so `modifiedSince: best_effort`, with a README note that a host should overlap its windows by a few
  minutes. `list` without it uses the plain list endpoint, 100 per page.
- Deletes: `archived=true` lists, filtered by `archivedAt` at or after `since`. The vendor has no filter on that time
  and does not state the order, so `listDeleted` reads every archived record, 100 per page, and a page can be empty
  with a next one. A record without a readable `archivedAt` is kept, without `deletedAt`. How long archived records
  stay listed is unsettled, so `deletedWindowDays` is absent. After the archived records come the merged ones, for
  contacts, organizations and deals, the objects HubSpot merges: a search for records that have `hs_merged_object_ids` and
  changed at or after `since`, each id in it a deletion with `mergedInto` and without `deletedAt`. The archived list
  does not hold those ids. HubSpot gives no time of a merge, so an earlier merge comes again when the record that is
  left changes; the host's delete of an id that is gone changes nothing.
- Search: vendor filters narrow the results, then the connector keeps only exact matches. The vendor's string filters
  ignore case, so its result can hold more than an exact match. Organization `domain`: `IN` on the normalized domain with
  and without `www.`, then the normalized domains compared. Names: `EQ` on the trimmed name, then the trimmed names
  compared, case included. Contact email: `EQ` on the normalized address, then the normalized addresses compared, the
  additional ones too, because the vendor's filter on `email` finds a contact by them (settled 2026-12-24). Contact phone: `EQ` on four
  properties that HubSpot fills from `phone` and `mobilephone` (`hs_searchable_calculated_` and then `phone_number`,
  `mobile_number`, `international_phone_number` or `international_mobile_number`; the first two are without the country
  code), with the digits less the zeros at the start, then core's exact filter. A number with an extension is not
  found, because HubSpot leaves the extension out, and neither is a fax number. Measured on an account on 2026-12-24.
  Contact name: no property holds the full name, so one filter group has `firstname` `IN` every beginning of the name and
  `lastname` `IN` every end of it, cut at its spaces, in lower case as the docs ask of `IN`. Three more groups have
  `EQ` on `firstname`, `lastname` and `email` with the whole name. Then the unified name is compared, case included.
  Tried on an account on 2026-12-28 with a first and a last name of two words each. A contact with no name and no email
  has its id as `name`, and is not found by it.
  Lead email and phone: they are those of the lead's primary contact, so the contacts are found first, at most 100 at a
  time, then the leads with `hs_primary_contact_id` `IN` their ids (the docs allow 100 values; settled on an account on
  2026-12-28). The cursor holds the page of contacts and the page of their leads. A lead whose contact, as read, does
  not have the address or number is left out, because the search can lag behind a changed contact. 200 per page, the
  vendor's maximum.
  `searchConsistency: eventual` everywhere.
- Concurrency: `optimisticConcurrency: false`. Clearing a field sends an empty string.
- Custom fields: Properties API. The key is the property's internal name. Enum values are written by internal value;
  multi-select values are joined with semicolons. Numbers travel as strings, which map straight to `Decimal`.
  Types: `html` is `textarea`; an enumeration shown as `booleancheckbox` is `boolean`; a number with a currency hint is
  `money`, in the account's currency; a number with the percentage format is a `percent`, which HubSpot stores as a share of 1 (its
  help pages say so). `file`,
  `json`, `object_coordinates` and an enumeration whose options live outside the property (`externalOptions`) are
  `unsupported`. So is an enumeration without options: `hs_all_contact_vids` and `hs_all_attendee_emails` hold ids and
  addresses (settled 2026-12-23).
- Settled on 2026-12-23 against a test account: the answer to an update holds only the properties that changed, so every
  update reads the record afterwards. A record without links comes back in the `errors` of a `207` association read.
  `hs_email_headers` is accepted without names.
- Settled on 2026-12-24 against a test account: a contact with an email another one has is refused: a
  create with 409 and "Contact already exists. Existing ID: ...", an update with 400 and "... already has that value."
  Both are `duplicate`, and `duplicateOf` holds the id in the text. A create of a deal without a pipeline or a stage is
  refused. A merge makes a new record: a get of either old id answers with the new record and its id, and
  `hs_merged_object_ids` of the new one lists the old ids, joined with semicolons. The other email address goes to
  `hs_additional_emails`. The owners `email` filter ignores case, and its list takes a `limit` of at most 500. `IN` on
  `domain` ignores case. A new organization was found by search after 5 seconds and not after 2. A meeting without an owner is
  refused. `hs_additional_emails` joins addresses with semicolons, and so do `hs_email_to_email` and
  `hs_email_cc_email`. The batch association read gives `toObjectId` as a number (text is accepted too). An email's
  association to a lead has type id 599. Leads and tasks cannot be merged.
- Limits: `rate` 110 per 10 seconds per tenant for a browser sign-in, the limit of a marketplace app; 100 for a key, the
  limit of a private app on Free and Starter (190 on Professional and Enterprise); and 5 per second per tenant for the
  `<object>.search` operations only. The option `limits` replaces them all. The daily quota of a private app (250,000 on
  Free and Starter) is not declared.
  - Quota readings from the remaining-requests headers; search responses carry none.
- Errors: `{ status, message, category, errors[] }`. `429` with `policyName` `DAILY` is `quota_exhausted`, otherwise
  `rate_limited`. `423 Locked` retries after 2 seconds. `477` (account moving data centers) is `unavailable` with its
  `Retry-After`. `403` with missing scopes is `permission_denied`.
- Many fields: an address may name properties of 16,000 characters, and with 24,000 HubSpot answers 414 (measured on
  2026-12-26; its own contact properties take 10,800). So when the names take more than 15,000, a list and a get ask for
  the records without naming properties, and a batch read, which takes the names in its body, gets the values. The live
  suite passed with every read going that way.
- Unsettled: refresh token lifetime; which pipeline is the default one when none has the id
  `default`; how long archived records are listed; the private app tier limits by plan; whether an account without leads refuses the list of leads and an activity's links to leads, and with which
  status; which owner fields hold a queue's name.

- Webhooks are for version 2 of gimble (https://github.com/BlueRival/gimble/issues/80). The connector read them until
  0.0.26, whose `src/changes.ts` and `src/map/event.ts` hold the working code: version 3 of the request signature, made
  with `clientSecret`, over both the classic events (`contact.creation`) and the `object.*` events.
- What webhooks send, seen in an account on 2026-12-27 with contacts, organizations and deals, subscribed in both formats:
  - The type of an event is in `subscriptionType`, in both formats. No event had `eventType`, which one sample of the
    guide shows. It is still read when the other is missing.
  - `objectTypeId` holds the number, such as `0-1`, never a name.
  - An app that is subscribed in both formats gets each change twice in one request. The connector reports it once.
  - A merge makes a new record: `newObjectId` and `objectId` name it, and `mergedObjectIds` holds both old ones. No
    `creation` or `deletion` is sent for them.
  - Events arrive within about a second. Nothing arrived for changes made in the first 10 seconds after the
    subscriptions were deployed, and everything did from 90 seconds on.
- Unsettled for webhooks: what a restore sends, because it can only be made in HubSpot's own pages; whether an app whose
  sign-in is a service key can receive events.
