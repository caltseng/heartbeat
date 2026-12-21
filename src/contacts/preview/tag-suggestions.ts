interface TagSuggestionGroup { name: string | null; members: string[] }
interface TagSuggestionPerson { id: string; tags: string[]; household?: string; domains?: string[]; areaCodes?: string[] }
interface TagKeywords { groupKeywords: string[]; domains: string[]; areaCodes: string[] }
interface TagSuggestion { tag: string; confidence: number; reason: string; relatedCount: number; householdSources?: string[] }
interface TagSuggestionInput {
  people: TagSuggestionPerson[];
  groups: TagSuggestionGroup[];
  choices: ReadonlyMap<string, string>;
  rules: ReadonlyMap<string, TagKeywords>;
  businesses: ReadonlySet<string>;
  tagKey(tag: string): string;
}

const ACCEPT_TAG_CONFIDENCE = 75;

function parseTagKeywords(value: unknown, validTag: (value: unknown) => boolean, tagKey: (tag: string) => string) {
  // Shorthand methods keep these functions self-contained when serialized into triage.
  const { record, strings } = {
    record(v: unknown): v is Record<string, unknown> {
      return !!v && typeof v === 'object' && !Array.isArray(v);
    },
    strings(v: unknown, valid: (s: string) => boolean): string[] {
      if (!Array.isArray(v) || v.length > 25 || !v.every((s: unknown) => typeof s === 'string' && valid(s)))
        throw new Error('Use up to 25 valid entries in each list.');
      return [...new Set<string>(v)];
    }
  };
  if (!record(value) || Object.keys(value).sort().join() !== 'schemaVersion,tags' || value.schemaVersion !== 1 ||
    !record(value.tags) || Object.keys(value.tags).length > 50) throw new Error('Expected a version 1 tag keyword map.');
  const rules = new Map<string, TagKeywords>();
  for (const [tag, row] of Object.entries(value.tags)) {
    const key = tagKey(tag);
    if (!validTag(tag) || rules.has(key) || !record(row) || Object.keys(row).sort().join() !== 'areaCodes,domains,groupKeywords')
      throw new Error('Use a distinct tag name and provide groupKeywords, domains and areaCodes for each tag.');
    rules.set(key, {
      groupKeywords: strings(row.groupKeywords, s => validTag(s) && /[\p{L}\p{N}]/u.test(s)),
      domains: strings(row.domains, s => s.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))
        .map(s => s.toLowerCase()),
      areaCodes: strings(row.areaCodes, s => /^[2-9]\d{2}$/.test(s))
    });
  }
  return rules;
}

function rankTagSuggestions({ people, groups, choices, rules, businesses, tagKey }: TagSuggestionInput) {
  const { words } = {
    words(s: string): string {
      return (s.normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ');
    }
  };
  const tagsByPerson = new Map(people.filter(p => !businesses.has(p.id)).map(p => [p.id, new Set(p.tags.map(tagKey))]));
  const households = new Map<string, Map<string, string[]>>();
  const groupEvidence = new Map<string, { matches: Map<string, number>; peers: Map<string, string[]> }[]>();
  for (const p of people) {
    if (!p.household || businesses.has(p.id)) continue;
    const members = households.get(p.household) ?? new Map<string, string[]>();
    for (const key of tagsByPerson.get(p.id) ?? []) {
      const ids = members.get(key) ?? [];
      ids.push(p.id); members.set(key, ids);
    }
    households.set(p.household, members);
  }
  const nameRules = [...choices].map(([key, tag]) =>
    [key, [...new Set([tag, ...(rules.get(key)?.groupKeywords ?? [])].map(words).filter(Boolean))]] as const);
  for (const group of groups) {
    const name = group.name ? words(group.name) : '', matches = new Map<string, number>();
    if (name) for (const [key, keywords] of nameRules) for (const keyword of keywords) {
      if (name === keyword) { matches.set(key, 85); break; }
      if (` ${name} `.includes(` ${keyword} `)) matches.set(key, 65);
    }
    const ids = new Set(group.members), peers = new Map<string, string[]>();
    for (const id of ids) for (const key of tagsByPerson.get(id) ?? []) {
      const tagged = peers.get(key) ?? [];
      tagged.push(id);
      peers.set(key, tagged);
    }
    for (const id of ids) {
      const rows = groupEvidence.get(id) ?? [];
      rows.push({ matches, peers }); groupEvidence.set(id, rows);
    }
  }
  const ranked = new Map<string, TagSuggestion[]>();
  for (const p of people) {
    if (businesses.has(p.id)) continue;
    const suggestions: TagSuggestion[] = [];
    for (const [key, tag] of choices) {
      const signals: { score: number; reason: string }[] = [];
      let named = 0, namedScore = 0, chats = 0;
      const tagged = new Set<string>();
      for (const group of groupEvidence.get(p.id) ?? []) {
        const match = group.matches.get(key) ?? 0, peers = group.peers.get(key);
        if (match) { named++; namedScore = Math.max(namedScore, match); }
        let hasPeer = false;
        for (const id of peers ?? []) if (id !== p.id) { tagged.add(id); hasPeer = true; }
        if (hasPeer) chats++;
      }
      if (named) signals.push({ score: namedScore,
        reason: named === 1 ? `Group chat name matches ${tag}` : `${named} group chat names match ${tag}` });
      if (tagged.size) signals.push({ score: Math.min(85, tagged.size * 25 + Math.min(chats - 1, 2) * 5),
        reason: `Shares ${chats === 1 ? 'a group chat' : `${chats} group chats`} with ${tagged.size === 1 ?
          `someone tagged ${tag}` : `${tagged.size} people tagged ${tag}`}` });
      const householdSources = (p.household ? households.get(p.household)?.get(key) ?? [] : []).filter(id => id !== p.id);
      for (const id of householdSources) tagged.add(id);
      if (householdSources.length) signals.push({ score: 80, reason: `Household with someone tagged ${tag}` });
      const rule = rules.get(key), domain = p.domains?.find(d => rule?.domains.includes(d));
      if (domain) signals.push({ score: 80, reason: `Email domain ${domain}` });
      const code = p.areaCodes?.find(c => rule?.areaCodes.includes(c));
      if (code) signals.push({ score: 30, reason: `Area code ${code}` });
      if (!signals.length) continue;
      signals.sort((a, b) => b.score - a.score);
      suggestions.push({ tag, relatedCount: tagged.size, confidence: Math.min(100, signals.reduce((sum, s) => sum + s.score, 0)),
        reason: signals.slice(0, 2).map(s => s.reason).join(' · '),
        ...(householdSources.length ? { householdSources } : {}) });
    }
    if (suggestions.length) ranked.set(p.id, suggestions.sort((a, b) => b.confidence - a.confidence));
  }
  return ranked;
}

export { ACCEPT_TAG_CONFIDENCE, parseTagKeywords, rankTagSuggestions };
export type { TagKeywords, TagSuggestionGroup };
