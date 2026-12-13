import { review } from '../review/identity-review.ts';
export { tempFolder, browserFixture, browserResult, runBrowserChecks, cli, tsx } from '../../../scripts/fixtures.ts';

function mappingFixture(folder: string, collection: string, output: string, reason: string) {
  const request = { schemaVersion: 1, dataClass: 'synthetic', collection, output, reason };
  const inspect = () => review(request, folder, true);
  const apply = (operations: NonNullable<import('../core/types.ts').ReviewRequest['operations']>) => {
    const current = inspect();
    return review({ ...request, expectedRevision: current.revision,
      collectionDigest: current.collectionDigest, operations }, folder);
  };
  return { inspect, apply };
}

// Freshness tiles keyed by the source each one links to, with their visible text and data-age instants.
function freshnessTiles(html: string) {
  return new Map([...html.matchAll(/<a\b[^>]*href="sources\.html#source-([^"]+)"[^>]*>([^]*?)<\/a>/g)].map(([, id, body]) =>
    [id, { text: body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), ages: [...body.matchAll(/data-age="([^"]+)"/g)].map(m => m[1]) }]));
}

export { mappingFixture, freshnessTiles };
