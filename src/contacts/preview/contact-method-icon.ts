function contactMethodIcon(method: 'Email' | 'Text' | 'Call'): SVGSVGElement {
  const paths = {
    Email: 'M3 5h18v14H3z M3 6l9 7 9-7',
    Text: 'M21 16a2 2 0 0 1-2 2H8l-5 3V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z M7 8h10 M7 13h7',
    Call: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M11 18h2'
  };
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [name, value] of Object.entries({
    class: 'contact-method-icon', width: '16', height: '16', viewBox: '0 0 24 24',
    fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round',
    'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false'
  })) svg.setAttribute(name, value);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[method]);
  svg.append(path);
  return svg;
}

const CONTACT_METHOD_STYLE = '.contact-method-icon{flex:none;vertical-align:-3px;color:#314940}';

export { contactMethodIcon, CONTACT_METHOD_STYLE };
