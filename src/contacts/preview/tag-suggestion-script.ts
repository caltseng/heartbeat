import { ACCEPT_TAG_CONFIDENCE, parseTagKeywords, rankTagSuggestions } from './tag-suggestions.ts';

// This fragment shares the triage draft state; storage holds only owner settings and dismissal keys.
const TAG_SUGGESTIONS_SCRIPT = `
const ACCEPT_CONFIDENCE=${ACCEPT_TAG_CONFIDENCE};
const parseKeywords=${parseTagKeywords.toString()},rankSuggestions=${rankTagSuggestions.toString()};
const keywordsKey=keyOf('heartbeat.friendshipTagKeywords.v1:',null),DISMISSED='heartbeat.friendshipTagDismissed.v1:';
const keywordInput=$('tag-keywords-input'),keywordStatus=$('tag-keywords-status');
const catalogueTags=new Map((data.catalogue??[]).map(tag=>[tagKey(tag),tag]));
let keywordRules,keywordError='',evidenceError='',lastKeywords,suggestionRows=new Map(),suggestionKey;
const defaultKeywords=tag=>({groupKeywords:/[\\p{L}\\p{N}]/u.test(tag)?[tag]:[],domains:[],areaCodes:[]});
function readKeywords(){
try{
lastKeywords=localStorage.getItem(keywordsKey);
const saved=lastKeywords===null?new Map():parseKeywords(JSON.parse(lastKeywords),validTag,tagKey);
const oversized=new Set();
keywordRules=new Map([...catalogueTags].map(([key,tag])=>[key,saved.get(key)??defaultKeywords(tag)]));
for(const {tag,mergeInto} of data.retiredTags??[]){
if(!mergeInto)continue;
const old=saved.get(tagKey(tag)),target=keywordRules.get(tagKey(mergeInto));
if(!old)continue;
for(const field of ['groupKeywords','domains','areaCodes']){
target[field]=[...new Set([...target[field],...old[field]])];
if(target[field].length>25)oversized.add(mergeInto+' ('+field+')');}
}
if(keywordInput)keywordInput.value=JSON.stringify({schemaVersion:1,tags:Object.fromEntries([...keywordRules]
.map(([key,rule])=>[catalogueTags.get(key),rule]))},null,2);
keywordError='';if(keywordInput)$('tag-keywords-save').disabled=false;
if(keywordStatus&&oversized.size){
keywordStatus.textContent='Merged lists over 25 entries: '+[...oversized].join(', ')+
'. All entries are kept for suggestions. Choose which entries to keep before saving.';
return;}
}catch{
keywordRules=null;keywordError='Suggestion keywords could not be read. Reload before editing them.';
if(keywordInput){keywordInput.value='';$('tag-keywords-save').disabled=true;}
}
if(keywordStatus)keywordStatus.textContent=keywordError;
}
readKeywords();
$('tag-keywords-save')?.addEventListener('click',()=>{
try{
if(localStorage.getItem(keywordsKey)!==lastKeywords)throw new Error('Keywords changed in another tab. Reopen these settings before saving.');
if(keywordInput.value.length>512000)throw new Error('Use a smaller keyword map.');
const value=JSON.parse(keywordInput.value),rules=parseKeywords(value,validTag,tagKey);
if([...rules.keys()].some(key=>!catalogueTags.has(key)))throw new Error('Use only tags in the catalogue.');
localStorage.setItem(keywordsKey,JSON.stringify(value));
}catch(e){keywordStatus.textContent='Keywords not saved. '+(e instanceof SyntaxError?'Check the JSON format.':
e instanceof DOMException?'Check browser storage.':e.message);return;}
readKeywords();keywordStatus.textContent='Suggestion keywords saved in this browser.';render();
});
$('tag-keywords')?.addEventListener('toggle',()=>{
if($('tag-keywords').open&&$('tag-keywords').dataset.keywordsChanged){delete $('tag-keywords').dataset.keywordsChanged;readKeywords();}
});
window.addEventListener('storage',e=>{
if(e.key===keywordsKey||e.key===null){
if($('tag-keywords')?.open){
const edit=keywordInput.value;readKeywords();keywordInput.value=edit;
$('tag-keywords').dataset.keywordsChanged='true';
keywordStatus.textContent='Keywords changed in another tab. Close and reopen these settings before saving.';$('tag-keywords-save').disabled=true;
}else readKeywords();
}
if(e.key===keywordsKey||e.key===null||idOf(e.key,DISMISSED)!==null||idOf(e.key,REVIEW)!==null||
transfer&&e.key?.startsWith('heartbeat.decisionOps.v2:'))render();
});
function indexSuggestions(businesses){
let excluded=businesses&&new Set(businesses);
// Read current evidence without refreshing the revisions that guard draft edits and Undo.
if(excluded)try{
if(transfer){
for(const {target:[kind,id],value} of transfer.all(true))
if(kind==='tag-review'&&value==='business'&&byId.has(id))excluded.add(id);
}else for(let i=0;i<localStorage.length;i++){
const key=localStorage.key(i),id=idOf(key,REVIEW);
if(id!==null&&byId.has(id)&&localStorage.getItem(key)==='business')excluded.add(id);}
}catch{excluded=null;}
evidenceError=excluded?'':'Saved business choices could not be read. Suggestions are unavailable.';
const key=excluded&&keywordRules?JSON.stringify([lastKeywords,[...excluded],[...tagChoices],people.map(p=>p.tags)]):null;
if(key===suggestionKey)return;
suggestionKey=key;
suggestionRows=key===null?new Map():rankSuggestions({people:people.filter(p=>p.hasIdentity),
groups:data.suggestionGroups??[],choices:tagChoices,rules:keywordRules,businesses:excluded,tagKey});
}
function dismissedTags(id){
const value=JSON.parse(localStorage.getItem(keyOf(DISMISSED,id))??'[]');
if(!Array.isArray(value)||!value.every(key=>typeof key==='string'))throw new Error('Invalid dismissed tags');
return new Set(value);
}
function suggestionsFor(id){
const rows=suggestionRows.get(id);
if(!rows||done(id)||reviewOf(id)==='business')return [];
let dismissed;
try{dismissed=dismissedTags(id);}catch{return null;}
const mine=new Set(effective(id).map(tagKey));
return rows.filter(row=>!mine.has(tagKey(row.tag))&&!dismissed.has(tagKey(row.tag)));
}
function suggestionChoices(id,businesses=businessIds(true),minConfidence=ACCEPT_CONFIDENCE){
indexSuggestions(businesses);
const choices=(suggestionsFor(id)??[]).filter(row=>row.confidence>=minConfidence).map(row=>row.tag);
const inherited=new Set(choices.flatMap(tag=>resolve([tag]).inherited.map(parent=>tagKey(parent.tag))));
return choices.filter(tag=>!inherited.has(tagKey(tag)));
}
function markSuggestedChoice(button,suggestion){
if(!suggestion)return;
button.classList.add('suggested');
button.title=suggestion.reason;
button.setAttribute('aria-description','Suggested: '+suggestion.reason);
}
function showSuggestions(list,id,rows,say, refocusAfterDismiss){
const error=keywordError||evidenceError;
list.replaceChildren();list.hidden=!error&&rows!==null&&!rows.length;
if(error||rows===null){
const li=document.createElement('li');
li.textContent=error||'Dismissed suggestions could not be read. Reload to try again.';list.append(li);return;
}
for(const {tag,confidence,reason} of rows){
const li=document.createElement('li'),b=document.createElement('button');
li.textContent=tag+' — '+reason+(confidence<ACCEPT_CONFIDENCE?' (choose separately)':'');
b.type='button';b.className='tag-button';b.textContent='Dismiss';
b.setAttribute('aria-label','Dismiss '+tag+' suggestion');
b.addEventListener('click',()=>{
try{const dismissed=dismissedTags(id);dismissed.add(tagKey(tag));
localStorage.setItem(keyOf(DISMISSED,id),JSON.stringify([...dismissed]));}
catch{say('This browser could not save the dismissal.');return;}
render();say('Dismissed '+tag+' for this contact.');refocusAfterDismiss();
});
li.append(b);list.append(li);
}
}
`;

export { TAG_SUGGESTIONS_SCRIPT };
