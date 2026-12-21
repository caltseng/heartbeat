import { fullNameKey } from '../core/identity.ts';

function sheetDetailNames(fields: Record<string, unknown> | undefined): string[] {
  const details = fields?.['Name details'];
  if (!Array.isArray(details)) return [];
  return details.flatMap((detail: unknown) => {
    if (typeof detail === 'string') return [detail];
    if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return [];
    const values = new Map(Object.entries(detail).flatMap(([key, value]) =>
      typeof value === 'string' && value.trim() ? [[key.toLowerCase().replace(/[^a-z]/g, ''), value.trim()] as const] : []));
    const read = (...keys: string[]) => keys.map(key => values.get(key)).find(Boolean);
    const first = read('first', 'firstname', 'givenname'), last = read('last', 'lastname', 'familyname', 'surname');
    const middle = read('middle', 'middlename', 'additionalname');
    const nickname = read('nickname');
    return [read('name'), read('displayname', 'formattedname', 'fullname'), nickname,
      first && last ? [first, middle, last].filter(Boolean).join(' ') : undefined,
      first && middle && last ? `${first} ${last}` : undefined,
      nickname && last && !fullNameKey(nickname) ? `${nickname} ${last}` : undefined].filter(Boolean);
  });
}

function sheetNameKeys(contact: { displayName: string | null; sheet?: { fields?: Record<string, unknown> } }) {
  return new Set([contact.displayName, ...sheetDetailNames(contact.sheet?.fields)].map(fullNameKey).filter(Boolean));
}

export { sheetDetailNames, sheetNameKeys };
