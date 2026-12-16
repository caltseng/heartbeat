import fs from 'node:fs';
import path from 'node:path';
import { createGuard, createValidators, hash, hashJSON, outputLocation, publish, readJSON, requestCLI } from '../core/lib.ts';
import { review } from '../review/identity-review.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import { projectSheet, seedSheet, validateWorkbook } from './sheet-directory.ts';
import type { SheetWorkbook } from '../model/sheet-tables.ts';
import type { MappingView, SourceRecord } from '../core/types.ts';

const requireValue = createGuard('invalid_sheet');
const { object, text } = createValidators(requireValue);

interface SeedRequest {
  schemaVersion: number; dataClass: string; workbook: unknown; workbookDigest: unknown; collection: unknown;
  mapping: unknown; mappingDigest: unknown; csv?: unknown; csvLinks?: { sourceId: string; personId: string }[]; output: unknown;
}

function seed(request: Partial<SeedRequest>, folder = process.cwd()) {
  requireValue(request?.schemaVersion === 1 && request.dataClass === 'synthetic',
    'Private Sheet processing is disabled.', 'private_collection_disabled');
  object(request, ['schemaVersion', 'dataClass', 'workbook', 'workbookDigest', 'collection', 'mapping',
    'mappingDigest', 'csv', 'csvLinks', 'output'], 'Sheet seed request');
  const input = readJSON(path.resolve(folder, text(request.workbook, 'Sheet workbook')));
  validateWorkbook(input.value);
  requireValue(input.digest === request.workbookDigest, 'Sheet bytes changed; inspect again.', 'sheet_conflict');
  const mapping = review({ schemaVersion: 1, dataClass: 'synthetic', collection: request.collection,
    output: request.mapping }, folder, true);
  requireValue(mapping.revision > 0 && hashJSON({ revision: mapping.revision, view: mapping.view }) === request.mappingDigest,
    'Canonical mapping changed; inspect again.', 'mapping_conflict');
  const view: MappingView = structuredClone(mapping.view);
  const identities: (SourceRecord & { personId: string })[] = structuredClone(mapping.identities);
  const workbook: SheetWorkbook = structuredClone(input.value);
  if (request.csv !== undefined) {
    const bytes = fs.readFileSync(path.resolve(folder, text(request.csv, 'synthetic CSV')));
    const contacts = projectGoogleCSV(bytes, 'synthetic', new Date().toISOString(), null, { preserveRows: true });
    const links: { sourceId: string; personId: string }[] = request.csvLinks ?? [];
    requireValue(Array.isArray(links) && new Set(links.map(link => link?.sourceId)).size === links.length,
      'CSV links require unique explicit source row IDs.');
    for (const link of links) {
      object(link, ['sourceId', 'personId'], 'CSV seed link');
      requireValue(contacts.contacts.some(contact => contact.id === link.sourceId) &&
        Object.hasOwn(view.people, link.personId) && view.people[link.personId].mergedInto === null,
      'CSV links must reference an existing row and active canonical person; names are not matching evidence.');
    }
    for (const contact of contacts.contacts) {
      const link = links.find(link => link.sourceId === contact.id);
      const id = link?.personId ?? contact.personId;
      requireValue(link !== undefined || !Object.hasOwn(view.people, id), 'CSV seed person ID collision.');
      if (!link) view.people[id] = { mergedInto: null };
      identities.push({ ...contact, personId: id, type: 'identity',
        isSelf: link !== undefined && identities.some(identity => identity.personId === id && identity.isSelf === true) });
    }
    // Keep every original column/byte without interpreting unknown profile content.
    requireValue(!Object.hasOwn(workbook, 'heartbeatSeedCSV'), 'Refuse to replace an existing seed attachment.');
    workbook.heartbeatSeedCSV = { encoding: 'base64', digest: hash(bytes), bytes: bytes.toString('base64') };
  } else requireValue(request.csvLinks === undefined, 'CSV links require a selected synthetic CSV.');
  const result = seedSheet(workbook, view, identities);
  const file = outputLocation(path.resolve(folder, text(request.output, 'Sheet output')));
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  publish(file, result);
  return { file, exitCode: 0 };
}

export function main() {
  return requestCLI({ commands: ['--seed', '--inspect'],
    usage: 'Usage: contacts:sheet --seed <synthetic-request.json> | --inspect <synthetic-workbook.json>',
    action: (file, folder, command) => {
      const input = readJSON(file);
      if (command === '--seed') {
        seed(input.value, folder);
        return { exitCode: 0, output: 'Synthetic Sheet seed saved without replacing source files. No live Sheet was changed.\n' };
      }
      const result = projectSheet(input.value, input.digest);
      return { exitCode: 0, output: JSON.stringify({ inputDigest: input.digest, ...result }, null, 2) + '\n' };
    },
    print: result => result.output, onError: error => {
      process.stderr.write(`Sheet operation failed [${error.code || 'sheet_failed'}]. No live Sheet was changed.\n`);
      return 1;
    } });
}
if (require.main === module) main();

export { seed };
