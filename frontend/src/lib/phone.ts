// Italian landline area codes with two or three digits, the leading 0 included; every other area
// code has four. The codes are prefix-free, so the first match is the area code.
const shortAreaCodes = new Set([
  "02",
  "06",
  "010",
  "011",
  "015",
  "019",
  "030",
  "031",
  "035",
  "039",
  "040",
  "041",
  "045",
  "049",
  "050",
  "051",
  "055",
  "059",
  "070",
  "071",
  "075",
  "079",
  "080",
  "081",
  "085",
  "089",
  "090",
  "091",
  "095",
  "099",
]);

// An Italian number grouped the way it is read out: a mobile as "333 123 4567", a landline split only
// after its area code ("0574 123456", "055 1234567", "02 12345678"); null for anything else.
function italian(number: string): string | null {
  if (/^3[0-9]{8,9}$/.test(number))
    return `${number.slice(0, 3)} ${number.slice(3, 6)} ${number.slice(6)}`;
  if (!/^0[1-9][0-9]{4,9}$/.test(number)) return null;
  const area = shortAreaCodes.has(number.slice(0, 2))
    ? 2
    : shortAreaCodes.has(number.slice(0, 3))
      ? 3
      : 4;
  return `${number.slice(0, area)} ${number.slice(area)}`;
}

// Stored numbers are "+" and digits or digits alone. Italian ones, with or without +39, are grouped;
// any other number is shown as stored, since a wrong grouping is harder to check than none.
export function formatPhone(value: string): string {
  const prefix = value.startsWith("+39") ? "+39 " : "";
  const grouped = italian(prefix ? value.slice(3) : value);
  return grouped === null ? value : prefix + grouped;
}
