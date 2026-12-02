import fs from 'node:fs';
import path from 'node:path';
import { manualOutputLocation } from './manual-retrieval.ts';
import { readMetadata } from './contact-dashboard.ts';
import { validatePeopleLinks } from './connection-graph.ts';
import { array, object, text, requireValue, publish, readJSONValue, hash } from './lib.ts';

function confirmationPaths(candidatesFile: string, output: string, dataClass: string, label: string) {
  const file = path.resolve(candidatesFile), target = path.resolve(output);
  manualOutputLocation(path.dirname(file), dataClass);
  manualOutputLocation(path.dirname(target), dataClass);
  requireValue(!fs.existsSync(target), `Choose a new ${label} links file.`, 'existing_output');
  return { file, target };
}

function approvalNumbers(candidates: { number: number }[], approve: string, allowAll = true) {
  const numbers = approve === 'none' ? [] : allowAll && approve === 'all' ?
    candidates.map(c => c.number) : approve.split(',').map(n => Number(n.trim()));
  requireValue(new Set(numbers).size === numbers.length && numbers.every(n => candidates.some(c => c.number === n)),
    `Approve distinct candidate numbers from this review, ${allowAll ? 'all, or ' : 'or '}none.`);
  return numbers;
}

function confirmPeopleLinks(candidatesFile: string, approve: string, output: string, dataClass = 'private', now = new Date().toISOString()) {
  const { file, target } = confirmationPaths(candidatesFile, output, dataClass, 'people');
  const { value } = readMetadata(file, dataClass);
  object(value, ['schemaVersion', 'dataClass', 'kind', 'inputs', 'candidates', 'ambiguousContactNames', 'unmatched', 'autoApplied'], 'people link candidates');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass &&
    ['people-link-candidates', 'identity-link-candidates'].includes(value.kind), 'Invalid people link candidates.');
  const candidates = array(value.candidates, 'candidates');
  requireValue(candidates.length <= 10000 && candidates.every(c => Number.isInteger(c.number) && c.number > 0) &&
    new Set(candidates.map(c => c.number)).size === candidates.length, 'Candidate numbers must be distinct positive integers.');
  const numbers = approvalNumbers(candidates, approve);
  let people = candidates.filter(c => numbers.includes(c.number)).map(c =>
    ({ displayName: text(c.displayName, 'display name'), members: array(c.members, 'members') }));
  if (value.kind === 'identity-link-candidates') {
    const byContact = new Map<string, typeof people[number]>();
    for (const person of people) {
      const anchors = person.members.filter(member => member.source === 'google-contacts');
      requireValue(anchors.length === 1, 'Identity candidates need one saved contact anchor.');
      const key = text(anchors[0].sourceKey, 'contact source key'), found = byContact.get(key);
      if (found) {
        requireValue(found.displayName === person.displayName, 'Contact candidate names conflict.');
        found.members.push(...person.members.filter(member => member.source !== 'google-contacts'));
      } else byContact.set(key, person);
    }
    people = [...byContact.values()];
  }
  const result = { schemaVersion: value.inputs?.sheetIdentityFingerprint &&
    people.some(person => person.members.some(member => member.source === 'google-contacts')) ? 2 : 1,
  dataClass, kind: 'owner-confirmed-people-links', confirmedAt: now, inputs: value.inputs, people };
  validatePeopleLinks(result, dataClass);
  publish(target, result);
  return { approved: numbers.length, entries: people.reduce((sum, p) => sum + p.members.length, 0), digest: hash(fs.readFileSync(target)) };
}

function confirmPhotoLinks(candidatesFile: string, approve: string, output: string, dataClass = 'private', now = new Date().toISOString()) {
  const { file, target } = confirmationPaths(candidatesFile, output, dataClass, 'photo');
  const value = readJSONValue(file);
  object(value, ['schemaVersion', 'dataClass', 'kind', 'photosInputDigest', 'museInputDigest', 'candidates', 'ambiguousParticipants'], 'photo link candidates');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && value.kind === 'photo-link-candidates', 'Invalid photo link candidates.');
  const candidates = array(value.candidates, 'candidates'), numbers = approvalNumbers(candidates, approve, false);
  const links = candidates.filter(c => numbers.includes(c.number)).flatMap(c =>
    array(c.slots, 'slots').map(slot => ({ ...slot, profileReference: text(c.profileReference, 'profile reference') })));
  publish(target, { schemaVersion: 1, dataClass, kind: 'owner-confirmed-photo-links', photosInputDigest: value.photosInputDigest,
    confirmedAt: now, links });
  return { approved: numbers.length, links: links.length, digest: hash(fs.readFileSync(target)) };
}

function confirmSelfLinks(candidatesFile: string, approve: string, output: string, dataClass = 'private', now = new Date().toISOString()) {
  const { file, target } = confirmationPaths(candidatesFile, output, dataClass, 'self');
  const value = readJSONValue(file);
  object(value, ['schemaVersion', 'dataClass', 'kind', 'museInputDigest', 'candidates', 'excludedWithoutChatId'], 'self link candidates');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && value.kind === 'self-link-candidates', 'Invalid self link candidates.');
  const candidates = array(value.candidates, 'candidates'), numbers = approvalNumbers(candidates, approve);
  const slots = candidates.filter(c => numbers.includes(c.number)).map(c => ({ source: c.source,
    reportedChatId: text(c.reportedChatId, 'reported chat ID'), participantIndex: c.participantIndex, participantName: c.participantName }));
  publish(target, { schemaVersion: 1, dataClass, kind: 'owner-confirmed-self-slots', museInputDigest: value.museInputDigest, confirmedAt: now, slots });
  return { approved: numbers.length, digest: hash(fs.readFileSync(target)) };
}

export { confirmPeopleLinks, confirmPhotoLinks, confirmSelfLinks };
