import { MAX_FRIENDSHIP_TAGS, MAX_FRIENDSHIP_TAG_LENGTH, friendshipTagKey, isFriendshipTag } from '../model/sheet-tables.ts';

export const SHEET_TAG_CACHE_SOURCE = `
const SAVED='heartbeat.friendshipTagSaved.v1:';
const MAX_FRIENDSHIP_TAG_LENGTH=${MAX_FRIENDSHIP_TAG_LENGTH},MAXLEN=MAX_FRIENDSHIP_TAG_LENGTH,MAX=${MAX_FRIENDSHIP_TAGS};
const tagKey=${friendshipTagKey.toString()},validTag=${isFriendshipTag.toString()};
const validTags=v=>Array.isArray(v)&&v.length<=MAX&&v.every(validTag)&&new Set(v.map(tagKey)).size===v.length;
const sheetCacheKey=(id,tab,person)=>SAVED+JSON.stringify([id,tab,person]);
const sheetFieldFresh=(value,stamp,retrieved)=>{
 if(!value||typeof value.savedAt!=='string'||retrieved>Date.parse(value.savedAt))return false;
 const observed=Date.parse(value[stamp]??value.savedAt);
 return Number.isFinite(observed)&&!(retrieved>observed);
};
const confirmedSheetTags=(value,retrieved)=>sheetFieldFresh(value,'tagsSavedAt',retrieved)&&validTags(value.tags)?value.tags:null;
`;
