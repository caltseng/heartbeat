import { MAX_FRIENDSHIP_TAGS, MAX_FRIENDSHIP_TAG_LENGTH, friendshipTagKey, isFriendshipTag } from '../model/sheet-tables.ts';

export const SHEET_TAG_CACHE_SOURCE = `
const SAVED='heartbeat.friendshipTagSaved.v1:';
const MAX_FRIENDSHIP_TAG_LENGTH=${MAX_FRIENDSHIP_TAG_LENGTH},MAXLEN=MAX_FRIENDSHIP_TAG_LENGTH,MAX=${MAX_FRIENDSHIP_TAGS};
const tagKey=${friendshipTagKey.toString()},validTag=${isFriendshipTag.toString()};
const validTags=v=>Array.isArray(v)&&v.length<=MAX&&v.every(validTag)&&new Set(v.map(tagKey)).size===v.length;
const sheetCacheKey=(id,tab,person)=>SAVED+JSON.stringify([id,tab,person]);
async function withSheetCacheLock(key,update){
 if(!navigator.locks)throw new Error('This browser cannot coordinate confirmed Sheet updates.');
 return navigator.locks.request(key,update);
}
const sheetFieldFresh=(value,stamp,retrieved)=>{
 if(!value||typeof value.savedAt!=='string'||retrieved>Date.parse(value.savedAt))return false;
 const observed=Date.parse(value[stamp]??value.savedAt);
 return Number.isFinite(observed)&&!(retrieved>observed);
};
const confirmedSheetTags=(value,retrieved)=>sheetFieldFresh(value,'tagsSavedAt',retrieved)&&validTags(value.tags)?value.tags:null;
function mergeSheetCache(raw,value,observedAfter){
 const old=raw&&typeof raw==='object'?raw:{},observed=new Date(observedAfter).toISOString();
 // A partial read-back must not advance another field's observation, including legacy cache entries.
 for(const [stamp,fields] of [['tagsSavedAt',['tags']],['faithSavedAt',['christianStatus','unconfirmedChristianStatus','christianStatusBlank']]]){
  if(Object.hasOwn(old,fields[0]))old[stamp]??=old.savedAt;
  if(!Object.hasOwn(value,fields[0])||Date.parse(old[stamp])>observedAfter)continue;
  for(const field of fields)old[field]=value[field];old[stamp]=observed;
 }
 if(value.verified)old.verified=value.verified;
 if(!(Date.parse(old.savedAt)>observedAfter))old.savedAt=observed;
 return old;
}
`;
