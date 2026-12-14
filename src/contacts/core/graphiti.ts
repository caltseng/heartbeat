// Graphiti is an ESM-only package pinned to a vendored tarball (see package.json). Heartbeat is CommonJS on
// Node 20, which cannot require() ESM, so entry points await loadGraphiti() once and renderers read it synchronously.
async function importGraphiti() {
  const [network, render] = await Promise.all([import('graphiti/network'), import('graphiti/static')]);
  return { layoutNetwork: network.layoutNetwork, renderNetworkSvg: render.renderNetworkSvg,
    staticMarkKey: render.staticMarkKey };
}
let loaded: Awaited<ReturnType<typeof importGraphiti>> | undefined;
let loading: ReturnType<typeof importGraphiti> | undefined;

async function loadGraphiti(): Promise<void> {
  loaded ??= await (loading ??= importGraphiti());
}
function graphiti() {
  if (!loaded) throw new Error('Graphiti is not loaded; await loadGraphiti() before rendering graphs.');
  return loaded;
}
// Graphiti returns diagnostics instead of throwing; a rejected layout is a Heartbeat programming error.
function unwrap<T>(result: { ok: true; value: T } | { ok: false; diagnostics: readonly unknown[] }): T {
  if (result.ok === true) return result.value;
  throw new Error(`Graphiti rejected the graph: ${JSON.stringify((result as { diagnostics: readonly unknown[] }).diagnostics)}`);
}
// Graphiti's static SVG is a role="img" drawing; Heartbeat layers its own labels and links over it.
function interactiveSvg(svg: string, attributes: string, overlay: string): string {
  const open = svg.indexOf('>');
  const head = svg.slice(0, open).replace(/ role="img" aria-label="[^"]*"/, '');
  if (!svg.endsWith('</svg>') || head === svg.slice(0, open)) throw new Error('Unexpected Graphiti SVG shape.');
  return `${head} ${attributes}${svg.slice(open, -'</svg>'.length)}${overlay}</svg>`;
}

export { loadGraphiti, graphiti, unwrap, interactiveSvg };
