'use strict';

// This function is also run as a standalone snippet in the approved browser panel.
function whatsappWeb({ mode, account, chatId, alreadyRead, privateDownloadVerified, explicitDay, reviewed } = {}) {
  const estimate = 'One already-read chat per batch; zero requests from the capture helper. Allow about a minute to open Chat info and save.';
  if (mode === 'estimate') return { estimate };
  const refuse = () => { throw new Error('WhatsApp capture stopped: check the approved chat, read state, metadata layout and save destination.'); };
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (mode !== 'save' || location.origin !== 'https://web.whatsapp.com' || alreadyRead !== true || privateDownloadVerified !== true ||
      typeof account !== 'string' || !uuid.test(account) || typeof chatId !== 'string' || !uuid.test(chatId)) refuse();
  const label = value => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 200 || /[\p{Cc}\u2028\u2029]/u.test(value)) refuse();
    return value.trim();
  };
  const record = ({ name, phone, self }, group) => {
    const rawPhone = phone === null ? null : label(phone).normalize('NFKC').replace(/[\s().\-\u2010-\u2015\u2212\p{Cf}]/gu, '');
    if (rawPhone !== null && !/^\+[1-9]\d{6,14}$/.test(rawPhone) || typeof self !== 'boolean' || !group && self ||
        name === null && !rawPhone && !self) refuse();
    return { name: name === null ? null : label(name), phone: rawPhone, self, days: [] };
  };
  const keys = (value, names) => value && typeof value === 'object' && Object.keys(value).length === names.length &&
    names.every(name => Object.hasOwn(value, name));
  const fromReview = () => {
    if (!keys(reviewed, ['name', 'kind', 'participants']) || !['group', 'direct'].includes(reviewed.kind) ||
        !Array.isArray(reviewed.participants) || !reviewed.participants.length ||
        reviewed.participants.length > (reviewed.kind === 'group' ? 100 : 1) ||
        !reviewed.participants.every(row => keys(row, ['name', 'phone', 'self']))) refuse();
    return { name: label(reviewed.name), group: reviewed.kind === 'group', rawDate: null,
      participants: reviewed.participants.map(row => record(row, reviewed.kind === 'group')) };
  };
  const fromRenderedFields = () => {
    const visible = node => !!node?.getClientRects().length;
    const one = (root, selector) => {
      const nodes = [...root.querySelectorAll(selector)].filter(visible);
      if (nodes.length > 1) refuse();
      return nodes[0] ?? null;
    };
    // Accept only visible scalar metadata fields, never a row/drawer's aggregate text.
    const scalar = element => {
      if (!element || element.children.length) refuse();
      return label(element.getAttribute('title') ?? element.textContent);
    };
    const row = one(document, '#pane-side [role="row"][aria-selected="true"]');
    const drawer = one(document, '[data-testid="chat-info-drawer"]');
    const chatKey = row?.getAttribute('data-chat-key');
    const unsafe = () => !visible(row) || row.getAttribute('aria-selected') !== 'true' ||
      !chatKey || row.getAttribute('data-chat-key') !== chatKey || drawer?.getAttribute('data-chat-key') !== chatKey ||
      !!row.querySelector('[data-testid*="unread"], [aria-label*="unread" i]');
    if (!drawer || unsafe()) refuse();
    const name = scalar(one(row, '[data-testid="cell-frame-title"]'));
    if (scalar(one(drawer, '[data-testid="chat-info-title"]')) !== name) refuse();
    // A full roster marker is required: a partial scroll viewport must not look complete.
    const direct = one(drawer, '[data-testid="contact-info"]');
    const group = one(drawer, '[data-testid="group-info"]');
    if (Boolean(direct) === Boolean(group)) refuse();
    const list = group ? one(group, '[data-testid="group-participants"]') : direct;
    if (!list) refuse();
    const rows = group ? [...list.querySelectorAll('[data-testid="group-participant"]')].filter(visible) : [direct];
    if (!rows.length || rows.length > 100 ||
        group && list.getAttribute('data-participant-count') !== String(rows.length)) refuse();
    const participants = rows.map(item => {
      const nameNode = one(item, '[data-testid="participant-name"]');
      const phoneNode = one(item, '[data-testid="participant-phone"]');
      const self = item.getAttribute('data-self');
      if (group && !['true', 'false'].includes(self)) refuse();
      return record({ name: nameNode ? scalar(nameNode) : null, phone: phoneNode ? scalar(phoneNode) : null, self: self === 'true' }, group);
    });
    const time = one(row, 'time[data-testid="cell-frame-date"]');
    if (unsafe() || !visible(drawer)) refuse();
    return { name, group: Boolean(group), participants, rawDate: time?.getAttribute('datetime') };
  };
  // When the layout changes, only the owner can transcribe the approved visible fields locally.
  const { name, group, participants, rawDate } = reviewed === undefined ? fromRenderedFields() : fromReview();
  const phones = participants.map(person => person.phone).filter(Boolean);
  if (new Set(phones).size !== phones.length || participants.filter(person => person.self).length > 1) refuse();
  if (rawDate && explicitDay && rawDate !== explicitDay && /^\d{4}-\d\d-\d\d$/.test(rawDate)) refuse();
  const date = explicitDay ?? rawDate ?? null;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const retrievedAt = new Date().toISOString();
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(retrievedAt));
  if (date !== null && (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date || date > today)) refuse();
  const batch = { schema: 'whatsapp-chat-days-v1', dataClass: 'private', method: 'web', account, retrievedAt, timeZone,
    chats: [{ id: chatId, name, kind: group ? 'group' : 'direct', participants, days: date ? [date] : [] }] };
  const href = URL.createObjectURL(new Blob([JSON.stringify(batch)], { type: 'application/json' }));
  try {
    const link = document.createElement('a');
    link.href = href;
    link.download = `whatsapp-days-${crypto.randomUUID()}.private.json`;
    link.click();
  } finally { setTimeout(() => URL.revokeObjectURL(href), 1000); }
  return { downloadRequested: true, chats: 1, participants: participants.length, dated: date !== null };
}

if (typeof module === 'object') module.exports = { whatsappWeb };
