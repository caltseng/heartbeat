import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runBrowserChecks, tempFolder } from '../dev/fixtures.ts';
import type { PreviewContact } from '../model/contact-data.ts';
import { CONTACT_INFO_SCRIPT, CONTACT_INFO_STYLE, packContactInfo, savedPostal } from './contact-info.ts';
import { WORKSPACE_STYLE } from './workspace-style.ts';

const person = (addresses: PreviewContact['addresses'], postal?: unknown[]) => ({ id: 'fixture', idKind: 'provider', sourceKey: 'fixture',
  personId: 'person-fixture', displayName: 'Ada Fixture', addresses,
  ...(postal ? { sheet: { fields: { 'Postal addresses': postal } } } : {}) }) as unknown as PreviewContact;

test('contact info packs every saved email and phone with its actions, and Sheet postal addresses as plain text', () => {
  const packed = packContactInfo(person([{ type: 'email', value: 'ada@example.invalid' }, { type: 'phone', value: '+15550100001' },
    { type: 'email', value: 'ada@example.invalid' }], ['1 Fixture Way\nTestville', { formattedValue: '2 Sample Road' }, { other: 'x' }, 42, '']));
  assert.deepEqual(packed, [[['email', 'ada@example.invalid', [['Email', 'mailto:ada@example.invalid']]],
    ['phone', '+15550100001', [['Text', 'sms:+15550100001'], ['Call', 'tel:+15550100001']]]], ['1 Fixture Way, Testville', '2 Sample Road']]);
  assert.deepEqual(savedPostal(person([])), [], 'contacts without Sheet fields have no postal addresses');
  assert.doesNotMatch(CONTACT_INFO_SCRIPT, /eval\(|fetch\(|XMLHttpRequest|https?:|__name|localStorage/);
});

test('contact info renders readable values, an Address toggle, an empty state and Copy confirmation', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'contact-info-synthetic-'), page = path.join(folder, 'page.html');
  const long = `${'unbrokenfictionalmailbox'.repeat(6)}@example.invalid`;
  const info = packContactInfo(person([{ type: 'email', value: long }, { type: 'phone', value: '+15550100001' }], ['1 Fixture Way']));
  fs.writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>${WORKSPACE_STYLE}\n${CONTACT_INFO_STYLE}</style></head>
<body><div id="full" style="width:300px"></div><div id="empty"></div><script>${CONTACT_INFO_SCRIPT}</script></body></html>`);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:1440px;height:900px';
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,api=win.heartbeatContactInfo,checks={};
 const box=api.render(api.unpack(${JSON.stringify(info)}),'Ada Fixture',{label:'Contact info for Ada Fixture'});
 doc.getElementById('full').append(box);
 const values=[...box.querySelectorAll('.contact-info-value')],email=values[0];
 checks.values=values.map(v=>v.textContent).join('|')===${JSON.stringify(`${long}|+15550100001|1 Fixture Way`)};
 checks.truncates=email.scrollWidth>email.clientWidth&&email.getClientRects().length===1&&email.title===email.textContent&&
  box.scrollWidth<=box.clientWidth;
 const postal=box.querySelector('details.contact-info-postal');
 checks.addressCollapsed=!postal.open&&postal.querySelector('summary').textContent==='Address'&&
  postal.querySelector('.contact-info-value').getClientRects().length===0;
 postal.querySelector('summary').click();checks.addressOpens=postal.open;
 const labels=[...box.querySelectorAll('.contact-info-actions>*')].map(a=>a.getAttribute('aria-label'));
 checks.accessibleActions=labels.join('|')===${JSON.stringify(['Email Ada Fixture (' + long + ')', 'Copy ' + long,
  'Text Ada Fixture (+15550100001)', 'Call Ada Fixture (+15550100001)', 'Copy +15550100001', 'Copy 1 Fixture Way'].join('|'))};
 let copied=null;
 Object.defineProperty(win.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text;}}});
 const copy=box.querySelector('[data-contact-copy="+15550100001"]');copy.click();
 await new Promise(resolve=>setTimeout(resolve,50));
 checks.copied=copied==='+15550100001'&&box.querySelector('[role=status]').textContent==='Copied'&&
  copy.previousElementSibling?.textContent==='Copied'&&copy.title==='Copied';
 await new Promise(resolve=>setTimeout(resolve,1700));
 checks.copiedClears=!box.querySelector('.contact-info-toast')&&box.querySelector('[role=status]').textContent===''&&copy.title==='Copy';
 Object.defineProperty(win.navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied');}}});
 doc.execCommand=()=>false;
 copy.click();await new Promise(resolve=>setTimeout(resolve,50));
 checks.copyFailure=box.querySelector('[role=status]').textContent==='Copy did not work. Select the text to copy it.';
 const empty=api.render(null,'Ben Fixture',{});doc.getElementById('empty').append(empty);
 checks.empty=empty.querySelector('.contact-info-empty')?.textContent==='No contact info saved'&&
  api.render({methods:[],postal:[]},'Ben Fixture',{empty:false})===null;
 const added=api.fromLists({emails:['ben@example.invalid'],phones:['+1 (555) 010-0002']},[]);
 checks.fromLists=JSON.stringify(added.methods.map(m=>m.links.map(l=>l.href)))===
  JSON.stringify([['mailto:ben@example.invalid'],['sms:+15550100002','tel:+15550100002']]);
 finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);`);
});
