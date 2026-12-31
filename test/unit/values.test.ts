import { CurrencyCode, CustomFieldChange, FieldDefinition } from '@gimble/core';
import { describe, expect, it } from 'vitest';
import { readValue, writeValue } from '../../src/map/values.js';

const owner = FieldDefinition.parse({
  objectType: 'organization',
  key: 'account_manager',
  label: 'Account manager',
  type: 'reference',
  referenceTo: ['user'],
  custom: true,
  required: false,
  readOnly: false,
});
const usd = CurrencyCode.parse('USD');
const change = (value: object) => CustomFieldChange.parse(value);

describe('readValue', () => {
  it('reads an owner id as a reference', () => {
    expect(readValue(owner, '77', usd)).toEqual({ type: 'reference', value: { id: '77' } });
  });
});

describe('writeValue', () => {
  it('writes a reference as its id', () => {
    expect(writeValue(change({ type: 'reference', value: { id: '77' } }), usd)).toEqual({ ok: true, text: '77' });
  });

  it('writes an amount in the account currency, and refuses one in another currency', () => {
    const amount = (currency: string) => change({ type: 'money', value: { amount: '5.10', currency } });
    expect(writeValue(amount('USD'), usd)).toEqual({ ok: true, text: '5.10' });
    expect(writeValue(amount('EUR'), usd)).toMatchObject({ ok: false });
  });
});

describe('percentages', () => {
  const discount = FieldDefinition.parse({
    objectType: 'deal',
    key: 'discount',
    label: 'Discount',
    type: 'percent',
    custom: true,
    required: false,
    readOnly: false,
  });
  const pairs = [
    ['0.75', '75'],
    ['0.05', '5'],
    ['0.125', '12.5'],
    ['0.07', '7'],
    ['0.00333', '0.333'],
    ['1.5', '150'],
    ['-0.5', '-50'],
    ['0', '0'],
    ['12345678901234567.89', '1234567890123456789'],
  ] as const;

  it('are stored as a share of 1, without any rounding', () => {
    for (const [stored, value] of pairs) {
      expect(readValue(discount, stored, usd)).toEqual({ type: 'percent', value });
      expect(writeValue(change({ type: 'percent', value }), usd)).toEqual({ ok: true, text: stored });
    }
  });

  it('are read from a share written without its zero', () => {
    expect(readValue(discount, '.75', usd)).toEqual({ type: 'percent', value: '75' });
  });

  it('are left out when the stored text is not a plain number', () => {
    expect(readValue(discount, 'about half', usd)).toBeUndefined();
  });
});
