import { type ConnectorVersion, type CrmConnector, UsageError } from '@gimble/core/connector';
import { API_VERSION } from './api.js';
import { authFor } from './auth.js';
import { callFeatures, calls } from './call.js';
import { emailFeatures, emails } from './email.js';
import { meetingFeatures, meetings } from './meeting.js';
import { organizations, organizationFeatures } from './organization.js';
import { contactFeatures, contacts } from './contact.js';
import { dealFeatures, deals } from './deal.js';
import { fields } from './fields.js';
import { leadFeatures, leads } from './lead.js';
import { narrow } from './narrow.js';
import { noteFeatures, notes } from './note.js';
import { type HubSpotOptions, Options } from './options.js';
import { pipelineFeatures, pipelines } from './pipeline.js';
import { allowedHosts, displayName, limits } from './profile.js';
import { taskFeatures, tasks } from './task.js';
import { userFeatures, users } from './user.js';

export type { HubSpotOptions } from './options.js';

const version: ConnectorVersion = {
  features: {
    user: userFeatures,
    organization: organizationFeatures,
    contact: contactFeatures,
    lead: leadFeatures,
    deal: dealFeatures,
    pipeline: pipelineFeatures,
    note: noteFeatures,
    task: taskFeatures,
    call: callFeatures,
    meeting: meetingFeatures,
    email: emailFeatures,
  },
  objects: {
    user: users,
    organization: organizations,
    contact: contacts,
    lead: leads,
    deal: deals,
    pipeline: pipelines,
    note: notes,
    task: tasks,
    call: calls,
    meeting: meetings,
    email: emails,
  },
  fields,
  narrow,
};

function checked(given: HubSpotOptions): Options {
  const parsed = Options.safeParse(given);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map(({ path, message }) => `${path.join('.') || 'options'}: ${message}`);
  throw new UsageError(`The connector options are not valid. ${problems.join(' ')}`);
}

/** The HubSpot connector, for `connectors` of `createCore`. Options that are wrong throw a `UsageError`. */
export class HubSpot implements CrmConnector {
  readonly name = 'hubspot';
  readonly displayName = displayName;
  readonly allowedHosts = allowedHosts;
  readonly versions = { [API_VERSION]: version };
  readonly defaultVersion: string;
  readonly auth: CrmConnector['auth'];
  readonly limits: CrmConnector['limits'];
  readonly timeoutMs: number | undefined;

  constructor(options: HubSpotOptions = {}) {
    const given = checked(options);
    this.auth = authFor(given);
    this.defaultVersion = given.defaultVersion ?? API_VERSION;
    this.limits = given.limits ?? limits;
    this.timeoutMs = given.timeoutMs;
  }
}
