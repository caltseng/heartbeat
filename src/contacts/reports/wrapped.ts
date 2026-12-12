import path from 'node:path';
import { errorCode, flagPairs, publish, publishText, requireValue, runCLI } from '../core/lib.ts';
import { localDate } from '../core/period.ts';
import { loadContactImport } from '../model/contact-import.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { connectionModel } from '../model/connection-graph.ts';
import type { ConnectionModel, GraphNode } from '../model/connection-types.ts';
import { messageLineage } from '../links/messages-observations.ts';
import type { Observation, Observations } from '../links/messages-observations.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';

// Heartbeat Wrapped: a read-only look back over one requested window of saved connection metadata. It audits coverage first,
// then reports only deterministic counts traceable to saved records. It never reads a source, writes a source, mutates
// identities or tags, contacts anyone, or infers new friends, reconnections, gaps, trends, milestones or strength.
const TOP = 5;
const UNNAMED = 'Unnamed connection';
const NOT_CLAIMED = ['new or first-time connections', 'reconnections or gaps in contact', 'increases, declines or trends',
  'relationship milestones', 'relationship strength, scores or percentages', 'activity outside the saved sample'];

interface WrappedInput {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  gmail: GmailSource | null;
  muse: readonly { source: string; records: readonly unknown[] }[];
  photos?: { photos: readonly unknown[] } | null;
  googlePhotos?: { connections: readonly unknown[] } | null;
  sources: readonly { source: string; label: string; retrievedAt: string | null; asOf: string | null;
    coverage: { start: string | null; end: string | null; completeness: string; basis: string };
    retrievals?: { label: string; retrievedAt: string | null }[] }[];
}
interface WrappedOptions { asOf: string; asOfExclusive?: boolean; timeZone: string; year?: number }
interface Item { label: string; count?: number; months?: string[]; people?: number; messages?: number; gmail?: number; tied?: boolean;
  evidence: { chats?: string[]; months?: string[] } }
interface Card { id: string; title: string; available: boolean; reason?: string; note?: string; items?: Item[] }

function lastCoveredDate(end: string, timeZone: string) {
  return localDate(Date.parse(end) - 1, timeZone);
}

function requestedWindow({ asOf, asOfExclusive, timeZone, year }: WrappedOptions) {
  const asOfDate = asOfExclusive ? lastCoveredDate(asOf, timeZone) : localDate(asOf, timeZone);
  const asOfYear = Number(asOfDate.slice(0, 4)), asOfMonth = Number(asOfDate.slice(5, 7));
  const month = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
  if (year !== undefined) {
    requireValue(Number.isInteger(year) && year >= 1970 && year <= asOfYear, 'Choose a calendar year no later than the as-of year.');
    return { kind: 'calendar-year', start: `${year}-01-01`, end: `${year}-12-31`, asOf, asOfDate, timeZone,
      months: Array.from({ length: 12 }, (_, i) => month(year, i + 1)) };
  }
  const months = Array.from({ length: 12 }, (_, i) => {
    const index = asOfYear * 12 + asOfMonth - 1 - 11 + i;
    return month(Math.floor(index / 12), index % 12 + 1);
  });
  return { kind: 'trailing-12-months', start: `${months[0]}-01`, end: asOfDate, asOf, asOfDate, timeZone, months };
}

// A Messages record is placed on a day only when its date has day precision and its year is either independently verified
// or bounded by the saved batch's own requested window; any other inferred date is unplaceable and never ranked.
function placedDate(message: Observation): string | null {
  if (message.inferredLocalDate === null || message.temporalPrecision !== 'day') return null;
  return message.yearIndependentlyVerified || message.requestedWindowMembership === 'inferred-inside' ? message.inferredLocalDate : null;
}

// Counts per key, one set of unique message keys per lineage; the result is the largest single lineage (a lower bound).
class LineageCounter {
  private readonly sets = new Map<string, Map<string, Set<string>>>();
  add(key: string, lineage: string, message: string) {
    if (!this.sets.has(key)) this.sets.set(key, new Map());
    const byLineage = this.sets.get(key);
    if (!byLineage.has(lineage)) byLineage.set(lineage, new Set());
    byLineage.get(lineage).add(message);
  }
  count(key: string): number { return Math.max(0, ...[...(this.sets.get(key)?.values() ?? [])].map(set => set.size)); }
  keys(): string[] { return [...this.sets.keys()]; }
  lineages(): number { return new Set([...this.sets.values()].flatMap(map => [...map.keys()])).size; }
}

function rank<T extends { label: string; id: string }>(rows: T[], value: (row: T) => number): (T & { tied: boolean })[] {
  const sorted = [...rows].sort((a, b) => value(b) - value(a) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return sorted.map(row => ({ ...row, tied: sorted.filter(other => value(other) === value(row)).length > 1 }));
}

function wrappedReport(input: WrappedInput, graph: ConnectionModel, options: WrappedOptions) {
  const window = requestedWindow(options);
  const { timeZone } = options;
  const inWindow = (date: string) => date >= window.start && date <= window.end;
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const person = (id: string): GraphNode | undefined => {
    const node = nodes.get(id);
    return node && !node.hidden && !node.business ? node : undefined;
  };
  const labelOf = (node: GraphNode) => node.naming === 'named' ? node.label : UNNAMED;
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const directChat = (id: string | undefined, platform: string) => {
    const chat = id === undefined ? undefined : chats.get(id);
    return chat && chat.platform === platform && chat.kind === 'one-to-one' && chat.members.length === 1 &&
      person(chat.members[0]) ? chat : undefined;
  };
  const personMonths = new Map<string, Set<string>>(), personChats = new Map<string, Set<string>>();
  const channelMonths = { messages: new Map<string, Set<string>>(), gmail: new Map<string, Set<string>>() };
  const monthPeople = new Map<string, Set<string>>();
  const observe = (nodeId: string, chatId: string, month: string, channel: 'messages' | 'gmail') => {
    for (const [map, value] of [[personMonths, month], [personChats, chatId], [channelMonths[channel], month]] as const) {
      if (!map.has(nodeId)) map.set(nodeId, new Set());
      map.get(nodeId).add(value);
    }
    if (!monthPeople.has(month)) monthPeople.set(month, new Set());
    monthPeople.get(month).add(nodeId);
  };

  // Google Messages: direct one-to-one conversations linked to exactly one person; groups and unresolved texts never count.
  const messages = { records: 0, placed: 0, inWindow: 0, outsideWindow: 0, unplaceable: 0, direct: 0, group: 0, unresolved: 0,
    uniqueDirect: 0, lineages: 0, overlappingBatches: 0, conflictingBatches: 0, gaps: [] as string[] };
  const messagesByPerson = new LineageCounter(), messagesByMonth = new LineageCounter(), messagesDirect = new LineageCounter();
  const observations = input.observations;
  if (observations) {
    const lineageOf = messageLineage(observations);
    const declaredGroups = new Set((observations.threads ?? []).filter(thread => thread.kind === 'group').map(thread => thread.threadUiId));
    messages.records = observations.messages.length;
    messages.gaps = [...observations.gaps];
    messages.overlappingBatches = (observations.batches ?? []).filter(batch => batch.overlapping > 0).length;
    messages.conflictingBatches = (observations.batches ?? []).filter(batch => batch.conflicting > 0).length;
    for (const message of observations.messages) {
      const date = placedDate(message);
      if (date === null) { messages.unplaceable++; continue; }
      messages.placed++;
      if (!inWindow(date)) { messages.outsideWindow++; continue; }
      messages.inWindow++;
      const chatId = graph.textThreadChats?.get(message.threadUiId), chat = directChat(chatId, 'messages');
      if (!chat) {
        if (declaredGroups.has(message.threadUiId) || (chatId !== undefined && chats.get(chatId)?.kind === 'group')) messages.group++;
        else messages.unresolved++;
        continue;
      }
      messages.direct++;
      const lineage = lineageOf(message.threadUiId), key = JSON.stringify([message.threadUiId, message.messageUiId]);
      const month = date.slice(0, 7), nodeId = chat.members[0];
      messagesByPerson.add(nodeId, lineage, key);
      messagesByMonth.add(month, lineage, key);
      messagesDirect.add('all', lineage, key);
      observe(nodeId, chat.id, month, 'messages');
    }
    messages.uniqueDirect = messagesDirect.count('all');
    messages.lineages = messagesDirect.lineages();
  }

  // Gmail: only a message whose sole non-owner address is a direct correspondent named by a saved contact or owner-confirmed
  // person counts. Shared emails never fan out, and raw addresses or header-only names are never treated as known people.
  const gmail = { rows: 0, inWindow: 0, outsideWindow: 0, direct: 0, shared: 0, unlinked: 0, duplicates: 0 };
  const savedName = (node: GraphNode) => node.naming === 'named' && !node.unmatchedAddresses?.some(address => address.source === 'gmail');
  const gmailByPerson = new Map<string, number>(), gmailByMonth = new Map<string, number>();
  if (input.gmail) {
    const seen = new Set<string>(), owner = graph.gmailDirect?.owner ?? new Set<string>();
    gmail.rows = input.gmail.observations.length;
    for (const row of input.gmail.observations) {
      const key = JSON.stringify([row.timestamp, row.direction, row.from, row.to, row.cc]);
      if (seen.has(key)) { gmail.duplicates++; continue; }
      seen.add(key);
      const date = localDate(row.timestamp, timeZone);
      if (!inWindow(date)) { gmail.outsideWindow++; continue; }
      gmail.inWindow++;
      const others = [...new Set([row.from, ...row.to, ...row.cc])].filter(address => !owner.has(address));
      const chat = others.length === 1 ? directChat(graph.gmailDirect?.chats.get(others[0]), 'gmail') : undefined;
      if (others.length !== 1) { gmail.shared++; continue; }
      if (!chat || !savedName(nodes.get(chat.members[0]))) { gmail.unlinked++; continue; }
      gmail.direct++;
      const month = date.slice(0, 7), nodeId = chat.members[0];
      gmailByPerson.set(nodeId, (gmailByPerson.get(nodeId) ?? 0) + 1);
      gmailByMonth.set(month, (gmailByMonth.get(month) ?? 0) + 1);
      observe(nodeId, chat.id, month, 'gmail');
    }
  }

  const observedMonths = window.months.filter(month => monthPeople.has(month));
  const activity = input.sources.filter(source => source.source === 'text-messages' || source.source === 'email');
  const covers = (source: WrappedInput['sources'][number]) => source.coverage.completeness === 'complete' &&
    source.coverage.start !== null && source.coverage.end !== null && localDate(source.coverage.start, timeZone) <= window.start &&
    lastCoveredDate(source.coverage.end, timeZone) >= window.end;
  const fullCoverage = activity.length > 0 && activity.every(covers) && messages.unplaceable === 0 && messages.gaps.length === 0;
  const evidence = (nodeId: string, channel?: 'messages' | 'gmail') => ({
    chats: [...personChats.get(nodeId)].filter(id => channel === undefined || chats.get(id).platform === channel).sort(),
    months: [...(channel ? channelMonths[channel] : personMonths).get(nodeId)].sort() });

  const cards: Card[] = [];
  const topCard = (id: string, channel: 'messages' | 'gmail', title: string, counts: Map<string, number>, missing: string) => {
    const rows = [...counts].filter(([, count]) => count > 0).map(([nodeId, count]) => ({ id: nodeId, label: labelOf(nodes.get(nodeId)), count }));
    if (rows.length === 0) { cards.push({ id, title, available: false, reason: missing }); return; }
    cards.push({ id, title, available: true, note: 'Counts saved records in this channel only; channels are never combined into one score.',
      items: rank(rows, row => row.count).slice(0, TOP).map(row => ({ label: row.label, count: row.count, tied: row.tied,
        evidence: evidence(row.id, channel) })) });
  };
  topCard('messages-direct', 'messages', 'Most-observed direct Google Messages conversations',
    new Map(messagesByPerson.keys().map(id => [id, messagesByPerson.count(id)])),
    observations ? 'No dated direct Google Messages conversation linked to a saved person falls inside the requested window.' :
      'No saved Google Messages observations were provided.');
  topCard('gmail-direct', 'gmail', 'Most-observed direct Gmail correspondents', gmailByPerson,
    input.gmail ? 'No direct Gmail message with a linked correspondent falls inside the requested window.' :
      'No saved Gmail metadata was provided.');

  if (observedMonths.length < 2) {
    const reason = 'Fewer than two months of the requested window have dated direct observations, so months cannot be compared.';
    cards.push({ id: 'busiest-months', title: 'Busiest observed months', available: false, reason });
    cards.push({ id: 'repeated', title: 'Connections observed across several months', available: false, reason });
  } else {
    const rows = observedMonths.map(month => ({ id: month, label: month, people: monthPeople.get(month).size }));
    cards.push({ id: 'busiest-months', title: 'Busiest observed months', available: true,
      note: 'Ranked by distinct people seen in direct conversations that month; per-channel record counts are shown separately.',
      items: rank(rows, row => row.people).slice(0, 3).map(row => ({ label: row.label, people: row.people, tied: row.tied,
        evidence: { months: [row.id] },
        ...(observations ? { messages: messagesByMonth.count(row.id) } : {}), ...(input.gmail ? { gmail: gmailByMonth.get(row.id) ?? 0 } : {}) })) });
    const repeated = [...personMonths].filter(([, months]) => months.size >= 2)
      .map(([nodeId, months]) => ({ id: nodeId, label: labelOf(nodes.get(nodeId)), months: months.size }));
    cards.push(repeated.length === 0 ?
      { id: 'repeated', title: 'Connections observed across several months', available: false,
        reason: 'No linked person has dated direct observations in two or more months of the window.' } :
      { id: 'repeated', title: 'Connections observed across several months', available: true,
        note: 'Distinct observed months only; months without observations are unknown, not gaps.',
        items: rank(repeated, row => row.months).slice(0, TOP).map(row => ({ label: row.label, count: row.months, tied: row.tied,
          evidence: evidence(row.id) })) });
  }

  const sheet = input.snapshot.sheet;
  const observedContacts = new Set([...personMonths.keys()].map(id => nodes.get(id).sheetContactKey).filter(Boolean));
  const circles: { id: string; label: string; members: Set<string> }[] = [];
  if (sheet) {
    const byPerson = new Map(input.snapshot.contacts.map(contact => [contact.personId, contact]));
    for (const [id, household] of Object.entries(sheet.households ?? {})) {
      circles.push({ id: `household:${id}`, label: household.label,
        members: new Set(household.people.map(personId => byPerson.get(personId)?.sourceKey).filter(Boolean)) });
    }
    const tags = new Map<string, Set<string>>();
    for (const contact of input.snapshot.contacts) {
      for (const tag of contact.sheet?.friendshipTags ?? []) {
        if (!tags.has(tag)) tags.set(tag, new Set());
        tags.get(tag).add(contact.sourceKey);
      }
    }
    for (const [tag, members] of tags) circles.push({ id: `tag:${tag}`, label: tag, members });
  }
  const circleRows = circles.map(circle => ({ ...circle, people: [...circle.members].filter(key => observedContacts.has(key)).length }))
    .filter(circle => circle.people > 0);
  cards.push(circleRows.length === 0 ? { id: 'circles', title: 'Connection circles', available: false,
    reason: sheet ? 'No saved household or friendship tag has a member with dated direct observations in the window.' :
      'Circles need a selected Sheet with explicit households or friendship tags.' } :
    { id: 'circles', title: 'Connection circles', available: true,
      note: 'Households and tags are the current saved Sheet snapshot, not proof of membership during the window.',
      items: rank(circleRows, row => row.people).slice(0, TOP).map(row => ({ label: row.label, people: row.people, count: row.members.size,
        tied: row.tied, evidence: {} })) });

  const unresolvedPeople = graph.nodes.filter(node => node.naming !== 'named' && !node.hidden && !node.business).length;
  return {
    schemaVersion: 1, kind: 'heartbeat-wrapped', dataClass: input.snapshot.dataClass,
    title: fullCoverage ? 'Heartbeat Wrapped' : 'Observed connections in the saved sample',
    window: { ...window, observedMonths, unobservedMonths: window.months.filter(month => !monthPeople.has(month)) },
    coverage: {
      fullCoverage,
      sources: input.sources.map(source => ({ label: source.label, retrievedAt: source.retrievedAt, asOf: source.asOf,
        coverage: source.coverage, ...(source.retrievals ? { retrievals: source.retrievals } : {}) })),
      messages, gmail,
      identityOnly: { contacts: input.snapshot.contacts.length, savedPhotos: input.photos?.photos.length ?? 0,
        googlePhotos: input.googlePhotos?.connections.length ?? 0 },
      recencyOnly: input.muse.map(source => ({ source: source.source, records: source.records.length })),
      unresolvedConnections: unresolvedPeople,
      excludedNonPeople: graph.nodes.filter(node => node.hidden || node.business).length
    },
    cards,
    notClaimed: NOT_CLAIMED
  };
}
type WrappedReport = ReturnType<typeof wrappedReport>;

function wrappedSummary(report: WrappedReport) {
  const { coverage } = report;
  const { gaps, ...messageCounts } = coverage.messages;
  return {
    title: report.title,
    window: report.window,
    coverage: {
      fullCoverage: coverage.fullCoverage,
      sources: coverage.sources.map(({ label, retrievedAt, asOf, coverage: { start, end, completeness }, retrievals }) => ({
        label, retrievedAt, asOf, start, end,
        completeness: completeness === 'complete' || completeness === 'partial' ? completeness : 'unknown',
        retrievals: retrievals?.map(({ retrievedAt }) => retrievedAt)
      })),
      messages: { ...messageCounts, gapCount: gaps.length },
      gmail: coverage.gmail,
      identityOnly: coverage.identityOnly,
      recencyOnly: coverage.recencyOnly,
      unresolvedConnections: coverage.unresolvedConnections,
      excludedNonPeople: coverage.excludedNonPeople
    },
    cards: report.cards.map(({ id, title, available, reason, note, items }) => ({
      id, title, available, reason, note,
      items: items?.map(({ count, people, messages, gmail, tied, evidence }, index) => ({
        rank: index + 1, count, people, messages, gmail, tied, months: evidence.months
      }))
    })),
    notClaimed: report.notClaimed
  };
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const md = (value: unknown) => String(value).replace(/[\r\n]+/g, ' ').replace(/([\\`*_{}[\]()#+!|<>~])/g, '\\$1');

function wrappedMarkdown(report: WrappedReport): string {
  const { window, coverage } = report, lines: string[] = [];
  lines.push(`# ${md(report.title)}`, '');
  lines.push(`Requested window: ${window.start} to ${window.end} (${md(window.timeZone)}), as of ${md(window.asOf)}. ` +
    `Dated direct observations appear in ${window.observedMonths.length} of its ${window.months.length} months. ` +
    (coverage.fullCoverage ? 'Saved activity sources report complete coverage of this window.' :
      'Saved coverage is partial or unknown, so this describes the saved sample, not the whole period.'), '');
  lines.push('## Coverage first', '');
  for (const source of coverage.sources) {
    lines.push(`- ${md(source.label)}: retrieved ${md(source.retrievedAt ?? 'unknown')}; coverage ${md(source.coverage.completeness)}` +
      (source.coverage.start || source.coverage.end ?
        ` (${md(source.coverage.start ?? 'unknown')} to ${md(source.coverage.end ?? 'unknown')}).` : ', dates unknown.'));
    for (const retrieval of source.retrievals ?? []) lines.push(`  - ${md(retrieval.label)}: retrieved ${md(retrieval.retrievedAt ?? 'unknown')}.`);
  }
  lines.push(`- Observed months: ${window.observedMonths.join(', ') || 'none'}. Months without observations are unknown: ${window.unobservedMonths.join(', ') || 'none'}.`);
  const m = coverage.messages;
  if (m.records) {
    lines.push(`- Google Messages: ${plural(m.records, 'saved record')}; ${m.unplaceable} unplaceable (unknown or unverified dates, never ranked); ` +
      `${m.outsideWindow} outside the window; ${m.inWindow} inside (${m.direct} direct, ${m.group} group, ${m.unresolved} unresolved). ` +
      `${m.uniqueDirect} unique direct records counted; ${m.lineages} separate snapshot lineages kept apart (largest used, never summed); ` +
      `${m.overlappingBatches} overlapping and ${m.conflictingBatches} conflicting batches.`);
    for (const gap of m.gaps) lines.push(`  - Gap: ${md(gap)}`);
  }
  const g = coverage.gmail;
  if (g.rows) {
    lines.push(`- Gmail: ${plural(g.rows, 'saved row')}; ${g.duplicates} identical duplicates excluded; ${g.outsideWindow} outside the window; ` +
      `${g.direct} direct with a saved person; ${g.shared} with several recipients (never split per person); ` +
      `${g.unlinked} with one unlinked or unnamed address (not ranked).`);
  }
  for (const source of coverage.recencyOnly) lines.push(`- ${md(source.source)} via Muse: ${source.records} recency records (latest activity only; not counted).`);
  lines.push(`- Identity-only (not interactions): ${coverage.identityOnly.contacts} saved contacts, ` +
    `${coverage.identityOnly.savedPhotos + coverage.identityOnly.googlePhotos} saved photos.`);
  lines.push(`- ${coverage.unresolvedConnections} connections lack a reviewed name and are shown as "${UNNAMED}"; ` +
    `${coverage.excludedNonPeople} hidden or business entries are excluded.`, '');
  lines.push('## Highlights', '');
  for (const card of report.cards) {
    lines.push(`### ${md(card.title)}`, '');
    if (!card.available) { lines.push(`Not shown: ${md(card.reason)}`, ''); continue; }
    if (card.note) lines.push(`_${md(card.note)}_`, '');
    for (const item of card.items) {
      const parts = [item.people !== undefined ? `${plural(item.people, 'person', 'people')} observed` : null,
        item.count !== undefined ? (card.id === 'repeated' ? plural(item.count, 'month') : card.id === 'circles' ?
          plural(item.count, 'saved member') : plural(item.count, 'record')) : null,
        item.messages !== undefined ? plural(item.messages, 'Messages record') : null,
        item.gmail !== undefined ? plural(item.gmail, 'Gmail message') : null,
        item.tied ? 'tied' : null].filter(Boolean);
      const refs = [item.evidence.chats?.length ? `chats ${item.evidence.chats.join(', ')}` : null,
        item.evidence.months?.length ? `months ${item.evidence.months.join(', ')}` : null].filter(Boolean);
      lines.push(`- ${md(item.label)}: ${parts.join('; ')}${refs.length ? `. Evidence: ${refs.join('; ')}` : ''}.`);
    }
    lines.push('');
  }
  lines.push('## Not claimed', '', `This report does not compute ${report.notClaimed.join(', ')}.`, '');
  return lines.join('\n');
}

export function main() {
  return runCLI(() => {
    const { flags, lists } = flagPairs(process.argv.slice(2), ['--input', '--output', '--observations', '--muse', '--photos',
      '--photo-links', '--self-links', '--gmail', '--people-links', '--time-zone', '--google-photos', '--contacts-exported-at',
      '--google-people', '--gmail-names', '--sheet', '--sheet-aliases', '--reviewed-sheet', '--messages-member-links',
      '--messages-identities', '--as-of', '--year'],
    { repeatable: ['--muse', '--observations', '--messages-identities', '--photos', '--photo-links'],
      pairs: 'Expected input/output argument pairs.', invalid: 'Invalid Wrapped arguments.' });
    requireValue((flags.has('--input') || flags.has('--google-people') || flags.has('--sheet')) && flags.has('--output') &&
      flags.has('--time-zone') && (!flags.has('--year') || /^\d{4}$/.test(flags.get('--year'))),
    'Usage: contacts:wrapped (--sheet <selected-sheet.json> | --input <owner-provided.csv> | --google-people <saved-connections.json>) --time-zone <IANA zone> --output <fresh-private-directory> [--as-of <instant>] [--year <YYYY>] [--observations <saved-metadata-batch.json>]... [--gmail <saved-gmail-metadata.json>] [the identity inputs accepted by contacts:csv]');
    const observationFiles = lists.get('--observations'), identityFiles = lists.get('--messages-identities');
    const imported = loadContactImport({ input: flags.get('--input'), output: flags.get('--output'),
      observationsFile: observationFiles.length ? observationFiles : undefined, museFiles: lists.get('--muse'),
      photosFile: lists.get('--photos'), photoLinksFile: lists.get('--photo-links'), timeZone: flags.get('--time-zone'),
      selfLinksFile: flags.get('--self-links'), gmailFile: flags.get('--gmail'), peopleLinksFile: flags.get('--people-links'),
      googlePhotosFile: flags.get('--google-photos'), contactsExportedAt: flags.get('--contacts-exported-at'),
      googlePeopleFile: flags.get('--google-people'), gmailNamesFile: flags.get('--gmail-names'), sheetFile: flags.get('--sheet'),
      sheetAliasesFile: flags.get('--sheet-aliases'), reviewedSheetFile: flags.get('--reviewed-sheet'),
      messagesMemberLinksFile: flags.get('--messages-member-links'),
      messagesIdentitiesFile: identityFiles.length ? identityFiles : undefined });
    const { snapshot, observations, muse, photos, timeZone, photoLinks, selfLinks, gmail, peopleLinks, googlePhotos, gmailNames,
      memberLinks, participantIdentities } = imported;
    const coverageEnd = observations?.coverage?.end ?? gmail?.coverage.end;
    const asOf = flags.get('--as-of') ?? coverageEnd ?? observations?.period.asOf;
    requireValue(typeof asOf === 'string' && Number.isFinite(Date.parse(asOf)), 'Provide --as-of when no saved activity source records one.');
    const graph = connectionModel({ observations, muse, photos, timeZone, photoLinks, selfLinks, gmail, peopleLinks,
      contacts: snapshot.contacts, googlePhotos, gmailNames, memberLinks, participantIdentities });
    const report = wrappedReport(imported, graph, { asOf: new Date(asOf).toISOString(), timeZone,
      asOfExclusive: !flags.has('--as-of') && coverageEnd != null,
      year: flags.has('--year') ? Number(flags.get('--year')) : undefined });
    publish(path.join(imported.folder, 'wrapped.json'), report);
    publishText(path.join(imported.folder, 'wrapped.md'), wrappedMarkdown(report));
    publish(path.join(imported.folder, 'wrapped-summary.json'), wrappedSummary(report));
    process.stdout.write('Private Wrapped report saved locally; it describes saved coverage only.\n');
    return 0;
  }, error => {
    process.stderr.write(`Wrapped report not saved (${errorCode(error) ?? 'wrapped_failed'}); inspect local inputs/output. No contact details printed.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { wrappedReport, wrappedMarkdown, requestedWindow, placedDate };
export type { WrappedReport, WrappedInput };
