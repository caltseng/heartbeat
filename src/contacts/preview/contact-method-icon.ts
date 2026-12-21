type ContactMethod = 'Email' | 'Text' | 'Call';

function contactIcon(name: ContactMethod | 'Check' | 'Clock' | 'More'): SVGSVGElement {
  const paths = {
    Email: 'M5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5z M3.5 7.5l8.5 6 8.5-6',
    Text: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z',
    Call: 'M9.3 2.5h5.4a2.8 2.8 0 0 1 2.8 2.8v13.4a2.8 2.8 0 0 1-2.8 2.8H9.3a2.8 2.8 0 0 1-2.8-2.8V5.3a2.8 2.8 0 0 1 2.8-2.8z M10.8 18.3h2.4',
    Check: 'm5 12.5 4.5 4.5L19 7.5',
    Clock: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0z M12 7.2V12l3.2 2',
    More: 'M3.8 12a1.2 1.2 0 1 1 2.4 0 1.2 1.2 0 1 1-2.4 0z M10.8 12a1.2 1.2 0 1 1 2.4 0 1.2 1.2 0 1 1-2.4 0z M17.8 12a1.2 1.2 0 1 1 2.4 0 1.2 1.2 0 1 1-2.4 0z'
  };
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const action = name === 'Check' || name === 'Clock' || name === 'More';
  for (const [attr, value] of Object.entries({
    class: action ? 'reach-out-action-icon' : 'contact-method-icon', width: '17', height: '17', viewBox: '0 0 24 24',
    fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round',
    'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false'
  })) svg.setAttribute(attr, value);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

const contactMethodIcon: (method: ContactMethod) => SVGSVGElement = contactIcon;
const CONTACT_METHOD_STYLE = '.contact-method-icon{flex:none;vertical-align:-3px;color:var(--text-2)}';

export { contactIcon, contactMethodIcon, CONTACT_METHOD_STYLE };
