import { UsageError } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { HubSpot } from '../../src/index.js';

const client = { clientId: 'client-1', clientSecret: 'secret-1' };

describe('new HubSpot', () => {
  it('refuses options that are not valid and names each problem', () => {
    expect(() => new HubSpot({ clientId: 'client-1' })).toThrow(UsageError);
    expect(() => new HubSpot({ clientId: 'client-1' })).toThrow(
      'The connector options are not valid. clientSecret: Give clientId and clientSecret together, or neither.',
    );
    expect(() => new HubSpot({ ...client, scopes: [], timeoutMs: 0 })).toThrow(/scopes: .+ timeoutMs: /);
  });

  it('uses the pinned API version whether or not the options name it', () => {
    expect(new HubSpot().defaultVersion).toBe('2026-09');
    expect(new HubSpot({ defaultVersion: '2026-09' }).defaultVersion).toBe('2026-09');
  });

  it('keeps to the limits of a marketplace app, and for a key to those of the lowest plan', () => {
    const perTenSeconds = new HubSpot(client).limits.flatMap(({ operations, credentialKinds, limit }) =>
      operations === undefined ? [[credentialKinds, limit]] : [],
    );
    expect(perTenSeconds).toEqual([
      [['oauth'], 110],
      [['api_key'], 100],
    ]);
  });

  it('counts the searches of every object against the search limit', () => {
    const { limits, versions } = new HubSpot();
    const searched = Object.entries(versions['2026-09'].objects).flatMap(([name, handler]) =>
      // Users are read from the owners, not with a search.
      handler.search === undefined || name === 'user' ? [] : [`${name}.search`],
    );
    const counted = limits.flatMap(({ operations = [] }) => operations);
    expect(searched.filter((operation) => !counted.includes(operation))).toEqual([]);
  });

  it('takes the limits of another plan, and a timeout', () => {
    const limits = [{ kind: 'rate', scope: 'tenant', limit: 190, windowMs: 10_000 }] as const;
    expect(new HubSpot({ limits, timeoutMs: 5000 })).toMatchObject({ limits, timeoutMs: 5000 });
  });
});
