import { CHART_EDIT_SOURCE, LEGACY_CHART } from '../model/decision-keys.ts';

// One browser store for chart controls and directory-only business choices, including an empty chart.
export const CHART_PREFERENCES_SCRIPT = `(()=>{
const key=${JSON.stringify(LEGACY_CHART)},transfer=window.heartbeatDecisions,lines={direct:true,text:true,group:false};
${CHART_EDIT_SOURCE}
function read(){
if(transfer)transfer.all(true);
const v=JSON.parse((transfer?transfer.get(['chart'])?.value:localStorage.getItem(key))||'null');
if(v!==null&&![v.hide,v.show,v.combine].every(Array.isArray))throw new Error('Invalid chart edits');
return {hide:v?.hide||[],show:v?.show||[],combine:v?.combine||[],business:Array.isArray(v?.business)?v.business:[],
person:Array.isArray(v?.person)?v.person:[],lines:Object.fromEntries(Object.entries(lines).map(([type,on])=>
[type,typeof v?.lines?.[type]==='boolean'?v.lines[type]:on]))};}
function write(before,after){
if(transfer){
if(!transfer.save(['chart'],'chart',JSON.stringify({before,after})))throw new Error('Graph choice not persisted');
return read();}
const next=applyChartEdit(read(),before,after);localStorage.setItem(key,JSON.stringify(next));return next;}
const flags=(edits,tag)=>[edits.business.includes(tag),edits.person.includes(tag)];
function directoryChoice(tag,basis){
let initial;try{initial=flags(read(),tag);}catch(error){}
const active=basis==='contacts'||!!initial&&(initial[0]||!!basis&&!initial[1]);
function change(expected,next){
try{const before=read();if(!flags(before,tag).every((flag,i)=>flag===expected[i]))return false;
const after={...before};
for(const [i,k] of ['business','person'].entries()){after[k]=before[k].filter(value=>value!==tag);if(next[i])after[k].push(tag);}
write(before,after);}
catch(error){return false;}
window.heartbeatRefreshChart?.(false);return true;}
return {active,locked:basis==='contacts',change(on){
const next=[on,!on&&!!basis];
return initial&&basis!=='contacts'&&change(initial,next)?()=>change(next,initial):null;}};
}
window.heartbeatChartPreferences={read,write,directoryChoice};
})();`;
