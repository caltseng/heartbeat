// Shared icon set and synthetic data for the Heartbeat UI direction mocks. All names are invented.
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  map: '<circle cx="12" cy="12" r="2.2"/><circle cx="12" cy="12" r="6.2"/><circle cx="12" cy="12" r="10"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18.2 14a6.5 6.5 0 0 1 3.3 6"/>',
  tag: '<path d="M3 12.2V4a1 1 0 0 1 1-1h8.2l8.6 8.6a1.5 1.5 0 0 1 0 2.1l-7 7a1.5 1.5 0 0 1-2.1 0z"/><circle cx="7.6" cy="7.6" r="1.4"/>',
  db: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7.5 8.5 6 8.5-6"/>',
  msg: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.8 18.3h2.4"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.2V12l3.2 2"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  sparkle: '<path d="M12 3.5 13.8 10 20.5 12l-6.7 2L12 20.5 10.2 14 3.5 12l6.7-2z"/>',
  repeat: '<path d="M17 2.5 20 5.5l-3 3"/><path d="M4 11.5v-2a4 4 0 0 1 4-4h12"/><path d="M7 21.5l-3-3 3-3"/><path d="M20 12.5v2a4 4 0 0 1-4 4H4"/>',
  skip: '<path d="m5 5 7 7-7 7M13 5l7 7-7 7"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  heart: '<path d="M12 20.5s-7.5-4.6-7.5-10.4A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 7.5 2.7c0 5.8-7.5 10.4-7.5 10.4z"/>',
  chart: '<path d="M4 20V11M10 20V5M16 20v-7M21 20H3"/>',
  inbox: '<path d="M3 13.5h5l1.5 3h5l1.5-3h5"/><path d="M5.2 5h13.6l2.2 8.5V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5.5z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  group: '<rect x="3" y="4" width="18" height="13" rx="3"/><path d="M8 21h8M12 17v4"/>',
  edit: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 6.5 3 3"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3.5V8h4.5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20.5V16h-4.5"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  bolt: '<path d="M13 2.5 4.5 13.5H12L11 21.5l8.5-11H12z"/>',
  filter: '<path d="M3.5 5h17l-6.5 8v6l-4 1.5V13z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  alert: '<path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5M12 17.4v.1"/>'
};
function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}
document.querySelectorAll('[data-i]').forEach(el => { el.insertAdjacentHTML('afterbegin', icon(el.dataset.i, el.dataset.ic || '')); });

const PLATFORM = {
  messenger: { label: 'Messenger', color: '#1877f2', glyph: 'M' },
  instagram: { label: 'Instagram', color: '#d6249f', glyph: 'IG' },
  messages: { label: 'Messages', color: '#1e8e3e', glyph: 'SMS' },
  gmail: { label: 'Gmail', color: '#d93025', glyph: '@' },
  groupme: { label: 'GroupMe', color: '#00aff0', glyph: '#' }
};
const HUES = ['#c97b63', '#7a9e7e', '#6b8fb3', '#b48ac2', '#d2a24c', '#5f9ea0', '#c4677f', '#8a7f6b', '#6f86c9', '#a3b35a'];
function hue(name) { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; }
function initials(name) { return name.split(/\s+|&/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase(); }
function avatar(name, size = 40, ring = '') {
  return `<span class="av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px;background:${hue(name)};${ring ? `box-shadow:0 0 0 3px ${ring}` : ''}">${initials(name)}</span>`;
}
const PEOPLE = ['Maya Chen', 'Jordan Reyes', 'Eli Brooks', 'Hana Kim', 'Marcus Webb', 'Lena Ortiz', 'Theo Nakamura', 'Grace Liu',
  'Omar Haddad', 'Sofia Rossi', 'Ben Carter', 'Ava Thompson', 'Noah Park', 'Zoe Martin', 'Iris Novak', 'Dev Sharma', 'Ruth Adler',
  'Kai Mendes', 'Nora Quinn', 'Leo Fischer', 'Tess Walker', 'Sam Okafor', 'June Ito', 'Ezra Cole', 'Mila Petrov', 'Owen Hart',
  'Lucy Tan', 'Felix Moreau', 'Anya Kowal', 'Jae Lim', 'Rosa Diaz', 'Cole Bennett', 'Ivy Zhang', 'Ari Levin', 'Nina Sato', 'Paul Greer'];
const TAGS = [
  { name: 'Family', color: '#c4677f' }, { name: 'College', color: '#6b8fb3' }, { name: 'Church', color: '#7a9e7e' },
  { name: 'Bay Area', color: '#d2a24c' }, { name: 'Work', color: '#8a7f6b' }, { name: 'Running club', color: '#5f9ea0' },
  { name: 'Neighbors', color: '#b48ac2' }, { name: 'High school', color: '#c97b63' }, { name: 'Book club', color: '#6f86c9' }
];
