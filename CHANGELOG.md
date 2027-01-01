# Change log

## 0.1.1 - 2027-01-01

- SECURITY.md says that version 0 is strictly for non-production use, and that all our software is used at your own risk and has no warranty.
- SECURITY.md no longer promises a time for an answer or a fix for version 0.

## 0.1.0 - 2026-12-31

- `companies` are now `organizations`, and every name with company in it follows, such as `organizationId`.
- Every organization has the type `company`.
- Needs `@gimble/core` 0.1.

## 0.0.28 - 2026-12-30

- Changed: the license is now the Apache License 2.0, which includes a patent grant. It was MIT. Versions up to 0.0.27 keep the MIT license.

## 0.0.27 - 2026-12-30

- Breaking: `HubSpot` replaces the earlier exports, and needs `@gimble/core` 0.0.208 or later.
- Breaking: reports of changes are gone until version 2 of gimble.
- Fixed: the `timeoutMs` option, and the limit on searches of deals.

## 0.0.26 - 2026-12-29

- Leads: `convert`.

## 0.0.25 - 2026-12-29

- README: the section "Status" is gone.

## 0.0.24 - 2026-12-29

- The package now needs `@gimble/core`, the new name of `@gimble/server`. Install `@gimble/core` and change your imports to it.

## 0.0.23 - 2026-12-29

- Leads: search by email and phone.

## 0.0.22 - 2026-12-29

- Leads: `companyName` and `website` can be read and written.
- Leads: `convertedContactId`, `convertedCompanyId` and `convertedDealId` are read.

## 0.0.21 - 2026-12-29

- Meetings: `attendees` can be read and written.

## 0.0.20 - 2026-12-28

- Deals: `source` tells where a deal came from. The custom field `hs_analytics_source` is now this field, and is read only.

## 0.0.19 - 2026-12-28

- Emails: `links` can hold leads.

## 0.0.18 - 2026-12-28

- Contacts are found by their exact full name.

## 0.0.17 - 2026-12-27

- Document that new webhook subscriptions take a minute or two to start.

## 0.0.16 - 2026-12-27

- Internal: the live test is removed. Every test runs against mocked answers.

## 0.0.15 - 2026-12-27

- Internal: coverage has a floor of 90 percent of each kind, and the number of tests is no longer recorded.

## 0.0.14 - 2026-12-27

- Fixed: a custom rich text property is read and written as plain text, not as HTML.

## 0.0.13 - 2026-12-27

- Fixed: `converted` and `convertedAt` of leads are read.

## 0.0.12 - 2026-12-27

- Fixed: percentage fields are of the type `percent`, with the value a person sees.

## 0.0.11 - 2026-12-27

- Added: the sign-in uses PKCE.

## 0.0.10 - 2026-12-27

- Internal: the live test can check webhooks.

## 0.0.9 - 2026-12-27

- Fixed: records can be read in an account with very many fields.

## 0.0.8 - 2026-12-26

- Internal: notes on how HubSpot renews a sign-in.

## 0.0.7 - 2026-12-26

- Fixed: a customer who signs in through your app can use contacts, deals and leads. Add these scopes to your app: `crm.objects.contacts.read`, `crm.objects.contacts.write`, `crm.objects.deals.read`, `crm.objects.deals.write`, and as optional scopes `crm.objects.leads.read` and `crm.objects.leads.write`. Then customers sign in again.
- Fixed: a connection without access to leads works for everything else.

## 0.0.6 - 2026-12-26

- Internal: the live test signs in through an app, and keeps the connection for later runs.

## 0.0.5 - 2026-12-26

- Internal: the install test installs exactly what the lock file names.

## 0.0.4 - 2026-12-26

- Fixed: the README gives a command for the live tests that works. `npm run test:live` takes no package name anymore.

## 0.0.3 - 2026-12-25

- Internal: the check of the source maps checks this package.

## 0.0.2 - 2026-12-25

- The first version on npm. 0.0.1 was tagged and never published.

## 0.0.1 - 2026-12-24

- Added: the HubSpot connector of gimble. It is tested against a HubSpot test account.
