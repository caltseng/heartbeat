import { friendshipTagKey, isFriendshipTag, MAX_FRIENDSHIP_TAGS } from './sheet-tables.ts';

export interface GroupTagDrafts {
  chartTags: [identity: string, tags: string[]][];
  rules: [group: string, tag: string, reviewed: string[]][];
}

export const MAX_GROUP_TAG_ROWS = 5000;

function checkGroupTagDrafts(value: unknown, maxRows: number, maxTags: number,
  validTag: typeof isFriendshipTag, tagKey: typeof friendshipTagKey): value is GroupTagDrafts {
  const digest = /^[a-f0-9]{64}$/;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
    !('chartTags' in value) || !('rules' in value)) return false;
  const { chartTags, rules } = value;
  if (!Array.isArray(chartTags) || chartTags.length > maxRows ||
    !Array.isArray(rules) || rules.length > maxRows) return false;
  const charts = new Set<string>(), groups = new Set<string>();
  for (const row of chartTags) {
    if (!Array.isArray(row) || row.length !== 2) return false;
    const [id, tags] = row;
    if (typeof id !== 'string' || !digest.test(id) || charts.has(id) || !Array.isArray(tags) || !tags.length ||
      tags.length > maxTags || !tags.every(validTag) ||
      new Set(tags.map(tagKey)).size !== tags.length) return false;
    charts.add(id);
  }
  for (const row of rules) {
    if (!Array.isArray(row) || row.length !== 3) return false;
    const [group, tag, reviewed] = row;
    if (typeof group !== 'string' || !digest.test(group) || !validTag(tag) ||
      !Array.isArray(reviewed) || reviewed.length > maxRows ||
      !reviewed.every(key => typeof key === 'string' && digest.test(key)) ||
      new Set(reviewed).size !== reviewed.length) return false;
    const key = JSON.stringify([group, tagKey(tag)]);
    if (groups.has(key)) return false;
    groups.add(key);
  }
  return true;
}

const isGroupTagDrafts = (value: unknown): value is GroupTagDrafts =>
  checkGroupTagDrafts(value, MAX_GROUP_TAG_ROWS, MAX_FRIENDSHIP_TAGS, isFriendshipTag, friendshipTagKey);

const groupTagScope = (workbook: string, tab: string, dataClass: string) =>
  'heartbeat.groupTagDrafts.v1:' + JSON.stringify([workbook, tab, dataClass]);

function readGroupTagDrafts(raw: string | null): GroupTagDrafts {
  if (raw === null) return { chartTags: [], rules: [] };
  const state: unknown = JSON.parse(raw).state;
  if (!isGroupTagDrafts(state)) throw new Error('Invalid group tag drafts');
  return state;
}

export const GROUP_TAG_DRAFT_SOURCE = `
const MAX_GROUP_TAG_ROWS=${MAX_GROUP_TAG_ROWS},MAX_FRIENDSHIP_TAGS=${MAX_FRIENDSHIP_TAGS};
const friendshipTagKey=${friendshipTagKey.toString()},isFriendshipTag=${isFriendshipTag.toString()};
const checkGroupTagDrafts=${checkGroupTagDrafts.toString()};
const isGroupTagDrafts=value=>checkGroupTagDrafts(value,MAX_GROUP_TAG_ROWS,MAX_FRIENDSHIP_TAGS,isFriendshipTag,friendshipTagKey);
const readGroupTagDrafts=${readGroupTagDrafts.toString()};`;

export { groupTagScope, isGroupTagDrafts };
