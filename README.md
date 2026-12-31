# @gimble/hubspot

<img src="https://bluerival.com/oss/gimble/_assets/_mascot/icon_center_300.png" alt="The gimble gibbon" width="180" align="right">

[![Release](https://github.com/BlueRival/gimble-hubspot-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/gimble-hubspot-connector/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/gimble-hubspot-connector/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/gimble-hubspot-connector)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_gimble-hubspot-connector&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_gimble-hubspot-connector)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/gimble-hubspot-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/gimble-hubspot-connector)
[![Socket Badge](https://badge.socket.dev/npm/package/@gimble/hubspot)](https://badge.socket.dev/npm/package/@gimble/hubspot)

**The HubSpot connector of [gimble](https://github.com/BlueRival/gimble), which puts one interface in front of many CRM systems.**

[Documentation](https://bluerival.com/oss/gimble/crms#hubspot) &middot; [Change log](https://github.com/BlueRival/gimble-hubspot-connector/blob/main/CHANGELOG.md)

<br clear="right">

## Setup

There are two ways to link HubSpot accounts:

- A service key links your own account. There is no app to make.
- An app with OAuth links your customers' accounts.

### 1. Install

```sh
npm install @gimble/core @gimble/hubspot @gimble/express @gimble/storage-postgres
```

### 2a. Make a service key, for your own account

From HubSpot: [Make API requests using a service key](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys).
You need to be a super admin, or have the permission "Developer tools access".

1. Open **Development**, then **Keys**, then **Service keys**, and click **Create service key**.
2. Enter a name, click **Add new scope**, select the scopes below except `oauth`, and click **Update**.
3. Click **Create** and confirm. Copy the key.

### 2b. Make an app, for your customers' accounts

From HubSpot: [Create a new app using the CLI](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/create-an-app) and
[App configuration](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/app-configuration).

1. Install the HubSpot CLI, sign in with `hs account auth`, and run `hs project create`. Choose **App** and **OAuth**.
2. Choose the distribution. `private` installs in the accounts that you put on a list. `marketplace` is for an app that you
   will list on the HubSpot Marketplace.
3. In `app-hsmeta.json`, set the return address and the scopes. The return address is the `publicUrl` of your
   transport, then `/hubspot/return`. It must use https, except on `http://localhost`:

```json
"auth": {
  "type": "oauth",
  "redirectUrls": ["https://app.example.com/api/crm/hubspot/return"],
  "requiredScopes": [
    "oauth",
    "crm.objects.companies.read",
    "crm.objects.companies.write",
    "crm.objects.contacts.read",
    "crm.objects.contacts.write",
    "crm.objects.deals.read",
    "crm.objects.deals.write",
    "crm.objects.owners.read",
    "sales-email-read"
  ],
  "optionalScopes": ["crm.objects.leads.read", "crm.objects.leads.write"]
}
```

4. Run `hs project upload`, then `hs project open`. Click the name of the app, then the **Auth** tab, and copy the client id
   and the client secret.

### Scopes

The connector asks for these by default:

- `oauth`: the account's details.
- `crm.objects.companies.read` and `crm.objects.companies.write`: organizations, notes, tasks, calls and meetings.
- `crm.objects.contacts.read` and `crm.objects.contacts.write`: contacts.
- `crm.objects.deals.read` and `crm.objects.deals.write`: deals and pipelines.
- `crm.objects.owners.read`: users. HubSpot has no way to write owners. To change who owns a record, write its `ownerId`.
- `sales-email-read`: emails. HubSpot refuses the fields and the list of emails without it, and `capabilities()` then has no
  emails.
- `crm.objects.leads.read` and `crm.objects.leads.write`, as optional scopes: leads. Only accounts with Sales Hub
  Professional or Enterprise have them. Any other account connects without them, and `capabilities()` then has no leads.

If your app has other scopes, pass the same list in the connector's `scopes` option. The connector then asks for exactly
those. An app needs the scopes for companies, contacts and deals: without one of them the connection cannot be used.

When you add scopes to an app that is installed already, each customer signs in again. HubSpot offers them an added
optional scope only after an admin of their account allows it: **Connected Apps**, **Approved apps**, **Manage access**,
**Data Permissions**.

### 3. Options

`new HubSpot(options)` takes these. All of them are optional.

| Option           | What it is                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `clientId`       | The client id of the app. With it and `clientSecret`, people can sign in through the browser. |
| `clientSecret`   | The client secret of the app.                                                                 |
| `scopes`         | The scopes to ask for, when they differ from the list above.                                  |
| `defaultVersion` | The version of HubSpot's API for new connections. There is one so far, which is the default.  |
| `limits`         | The request limits, in place of the ones under [Request limits](#request-limits).             |
| `timeoutMs`      | How long one try of a request may take, in milliseconds. The default is 30,000.               |

### 4. Add it to the core

```js
import { createCore } from '@gimble/core';
import { ExpressTransport } from '@gimble/express';
import { HubSpot } from '@gimble/hubspot';
import { PostgresStorage } from '@gimble/storage-postgres';

const core = createCore({
  encryptionKey: process.env.GIMBLE_KEY,
  storage: new PostgresStorage({ url: process.env.DATABASE_URL }),
  transport: new ExpressTransport({
    app,
    publicUrl: 'https://app.example.com/api/crm',
    userId: (request) => request.session.userId,
  }),
  connectors: [new HubSpot({ clientId: '...', clientSecret: '...' })],
});
await core.start();
const hubspot = core.connector('hubspot');
```

### 5. Link an account

With an app, in the browser. Send the person to `url`, and keep `id` with your customer:

```js
const { id, url } = await hubspot.auth.oauth.create({
  userId: request.session.userId,
  successUrl: 'https://app.example.com/crm/linked',
  failureUrl: 'https://app.example.com/crm/not-linked',
});
```

With a service key or the token of a private app. This works with an app and without one:

```js
const made = await hubspot.auth.key.create({ accessToken: '...' });
// { ok: true, id: '...' }
```

Then read and write:

```js
const crm = await hubspot.connect(id);
const page = await crm.contacts.list({ pageSize: 50 });
```

What each of these does is in the [README of `@gimble/core`](https://github.com/BlueRival/gimble#readme).

### 6. What your customer does

With an app, they sign in to HubSpot, choose the account, and approve the scopes. Each sign-in links one account.

## Request limits

The connector paces its requests for each HubSpot account:

- An account that signed in through your app: 110 requests per 10 seconds, the limit of a HubSpot marketplace app.
- An account linked with a key: 100 requests per 10 seconds, the limit of HubSpot's Free and Starter plans. Professional
  and Enterprise allow 190.
- Searches: 5 per second.

For an account on a higher plan, pass all the limits yourself:

```js
const objects = ['organization', 'contact', 'lead', 'deal', 'note', 'task', 'call', 'meeting', 'email'];
const searches = objects.map((object) => `${object}.search`);

new HubSpot({
  limits: [
    { kind: 'rate', scope: 'tenant', limit: 190, windowMs: 10_000 },
    { kind: 'rate', scope: 'tenant', operations: searches, limit: 5, windowMs: 1000 },
  ],
});
```

In an account with very many fields, each list and get takes one request more, because the names of the fields do not fit
in an address. To avoid that, name the custom fields you need in `fields`.

## Objects

- The `type` of every organization is `company`.
- Organizations and contacts: list, list by time of change, list deleted, get, create, update, delete and search.
- Users: list, get and search by email address, read only. They are HubSpot's owners. Deactivated owners are archived
  users. Queues are left out, so a page can hold fewer users than asked for.
- An organization, contact, note, task, call, meeting or email owned by a queue has no `ownerId`. Its queue is in the
  read-only custom field `owner_queue`, whose options are the account's queues.
- Notes: list, list by time of change, list deleted, get, create, update and delete. A note links to contacts,
  organizations, deals and leads. Writing `links` in an update makes them exactly the ones given. It is placed on the timeline at the time it is created. Some
  HubSpot plans have no leads: there `capabilities()` has no leads and allows no links to them (`maxLinks.lead` is 0), and links to
  leads are left out of what is read.
- Tasks: the same operations as notes, with the same links. A task's `due` is a moment (`kind: 'instant'`), and is
  required on create; a due date without a time is refused. `taskStatus` is HubSpot's task status, and `done` is true
  when it is `COMPLETED`. The time a task was completed is not read.
- Calls: the same operations as notes, with the same links. A call's `at` is required on create and is the time it
  took place. `phone` is the other party's number: the number called on an outbound call, the calling number on an
  inbound one. A create that gives `phone` also gives `direction`, and an update with only one of them
  reads the call for the other. `phone` cannot be cleared. `durationSeconds` is
  rounded to whole seconds. `outcome` is the key of one of the account's call outcomes, listed in the options of the
  `outcome` field.
- Meetings: the same operations as notes, with the same links, but not list deleted: HubSpot does not list deleted
  meetings. `subject`, `ownerId`, `startAt` and `endAt` are
  required on create and cannot be cleared. HubSpot keeps no all-day flag: a meeting reads with
  `allDay` false, and a write may give it only as `false`. `attendees` are users and contacts. Every contact a meeting links to attends it: a contact given in `attendees` becomes a link, and
  a contact given in `links` is read as an attendee. An update with `attendees` alone replaces the linked contacts and
  leaves the other links. HubSpot keeps no answers, and takes no attendee without a record. A meeting with no end
  time reads as ending when it starts. HubSpot's meeting outcome is the custom field `hs_meeting_outcome`.
- Emails: the same operations as notes, with the same links. An email's `at` is required on create. `direction` is
  `outbound` for an email sent or logged from HubSpot and `inbound` for a reply; a forwarded email has no direction.
  `from`, `to` and `cc` are written once, when the email is created, as the email's headers. HubSpot
  gives the recipients back in lower case, each address once. The send
  status is the custom field `hs_email_status`.
- Leads: list, list by time of change, list deleted, get, create, update, delete, convert and search by name, email and phone. A lead's names,
  job title, email address, phone numbers and address are those of its primary contact, and follow the contact rules.
  Create makes the contact, then the lead named after it; if the lead is refused, the error's `partial` names the
  contact that was made. `leadStatus` is HubSpot's lead label. A lead's
  `ownerId` is written when the lead is created and not after, because HubSpot drops a later change. `source` is set by
  HubSpot. `converted` is true while the lead's stage is in HubSpot's category Qualified, and `convertedAt` is the time it
  got there. HubSpot updates both some seconds after the stage changes. From then on `convertedContactId`,
  `convertedOrganizationId` and `convertedDealId` are the lead's primary contact, organization and deal. `organizationName` and
  `website` are the text fields Company name and Website URL of the contact. A contact without an organization name gives the name of the
  organization the lead is linked to, so `organizationName` cannot be cleared.
- Converting a lead: HubSpot has no call for it, so the connector makes the organization and the deal, links them to the lead and its contact, and
  then moves the lead to the first qualified stage of its pipeline. If a step fails, the error's `partial` names what was made.
  A lead converts into its own contact only. An organization to create is the one the lead already links to, else a new one with the
  lead's `organizationName` and `website`; a lead without
  a linked organization and without an `organizationName` is refused before anything is written. The contact gets the organization too when it has none.
- Deals: list, list by time of change, list deleted, get, create, update, delete and search by name. `organizationId` is the
  deal's primary organization and `contactIds` are all its contacts; writing
  `contactIds` in an update makes them exactly the ones given. HubSpot keeps the
  close date as a moment: `closeDate` is its day in the time zone of the account, and a write sends noon of the day.
  `outcome` comes from the probability of the deal's stage: 100% is won and 0% is lost. `closedAt` is the close date of
  a deal that is won or lost. A new deal without a stage goes to the first open stage of its pipeline. In an account
  with several currencies, an amount whose currency is not known is read without one.
- An update reads the record afterwards, because HubSpot answers with the changed fields only.
- A custom field that is a list without options, such as `hs_all_contact_vids`, has the type `unsupported`.
- A deal's `probability` changes to that of the stage when the deal moves, unless the update gives one. It cannot be
  emptied. `source` is HubSpot's original traffic source, read only: HubSpot takes it from the deal's contacts.
- Notes, tasks, calls and meetings: HubSpot keeps the text as HTML. `body` is that text without the tags, and
  `bodyHtml`, read only, is the HTML as HubSpot gives it. Clean it before you show it on a page. Writing `body` replaces
  the HTML, formatting included. The same holds for the value of a custom rich text property.
- Pipelines: list and get, read only, for deals.
- Organization search: by name or domain. Contact search: by email address, its additional ones
  included, by phone number or by full name. A phone number is found by all its digits, the country code included when HubSpot has
  one; a number with an extension and a fax number are not found. A contact
  without a first and a last name has its email address as its name. Lead search: by name, and by the email and phone of the lead's contact, under the same rules. Deal search: by name.
- Two contacts cannot have the same email address. A write that would make them so fails with `duplicate`, and
  `duplicateOf` holds the id of the contact that has it.
- A contact has one primary email address and any number of others. Each is read with the `kind` `other`, whatever it
  was written with. A written list replaces all of them. A contact has up to three phone numbers (work, mobile and fax,
  one each) and one address.
  A contact's organization is its primary organization. Changing the organization of a contact or a deal moves the primary mark: the
  organization it had stays linked in HubSpot, without the mark. An update that changes links takes several calls. When one
  fails, part of the change can be done; sending the same update again finishes it. A contact's `birthday`
  is read when HubSpot's date of birth, which is free text, holds a date such as `1990-05-17`.

## Changes since a time

`list` with `modifiedSince` uses HubSpot's search, which lags a little behind writes. A record changed just before a
list runs can be missing from it. When you sync in windows, start each window a few minutes before the end of the last
one, and upsert by id: a record can come more than once.

Home page: https://bluerival.com/oss/gimble/crms#hubspot

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/gimble-hubspot-connector/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/gimble-hubspot-connector/blob/main/NOTICE). Versions up to 0.0.27 keep the MIT license
they were released under.
