// A percentage in HubSpot is a share of 1, written from:
// https://knowledge.hubspot.com/properties/property-field-types-in-hubspot ("75% is stored as .75")

/** The decimal with its point moved by up to two places, in the text itself, because binary numbers would round. */
function moved(decimal: string, places: 2 | -2): string {
  const sign = decimal.startsWith('-') ? '-' : '';
  const digits = decimal.slice(sign.length);
  const point = `${digits}.`.indexOf('.') + 2 + places;
  const all = `00${digits.replace('.', '')}00`;
  const whole = all.slice(0, point).replace(/^0+(?=\d)/, '');
  const fraction = all.slice(point).replace(/0+$/, '');
  const number = fraction === '' ? whole : `${whole}.${fraction}`;
  return number === '0' ? number : `${sign}${number}`;
}

/** The percentage of a share: `75` for `0.75`. A text that is no number stays one that is none. */
export const percentOfShare = (share: string) => moved(share, 2);

/** The share of a percentage: `0.75` for `75`. */
export const shareOfPercent = (percent: string) => moved(percent, -2);
