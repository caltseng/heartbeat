import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

// Graphiti returns diagnostics instead of throwing; a rejected layout is a Heartbeat programming error.
export function unwrap<T>(result: { ok: true; value: T } | { ok: false; diagnostics: readonly unknown[] }): T {
  if (result.ok === true) return result.value;
  throw new Error(`Graphiti rejected the graph: ${JSON.stringify(result.diagnostics)}`);
}

// Static Graphiti owns the drawing and viewBox; the host can add its own accessible controls.
export function composeNetworkSvg(markup: string, attributes: Record<string, string>, overlay: string,
  personLinkLabel?: (id: string) => string): string {
  const parser = new DOMParser({ onError: (level, message) => { throw new Error(`${level}: ${message}`); } });
  const document = parser.parseFromString(markup, 'image/svg+xml');
  const svg = document.documentElement;
  for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
  if (personLinkLabel) {
    // Graphiti asks for an href for every mark; only people are keyboard stops in the report.
    for (const link of Array.from(svg.getElementsByTagName('a'))) {
      const person = link.getAttribute('data-person');
      if (person) {
        const label = personLinkLabel(person);
        link.setAttribute('aria-label', label);
        link.getElementsByTagName('title').item(0).textContent = label;
      } else {
        for (const name of ['href', 'tabindex', 'aria-label']) link.removeAttribute(name);
      }
    }
  }
  if (overlay) {
    const fragment = parser.parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${overlay}</svg>`, 'image/svg+xml');
    for (const child of Array.from(fragment.documentElement.childNodes)) svg.appendChild(document.importNode(child, true));
  }
  return new XMLSerializer().serializeToString(svg);
}
