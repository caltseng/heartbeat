import { review } from './identity-review.ts';
export { tempFolder, browserFixture, cli, tsx } from '../fixtures.ts';

function mappingFixture(folder: string, collection: string, output: string, reason: string) {
  const request = { schemaVersion: 1, dataClass: 'synthetic', collection, output, reason };
  const inspect = () => review(request, folder, true);
  const apply = (operations: NonNullable<import('./types.ts').ReviewRequest['operations']>) => {
    const current = inspect();
    return review({ ...request, expectedRevision: current.revision,
      collectionDigest: current.collectionDigest, operations }, folder);
  };
  return { inspect, apply };
}

export { mappingFixture };
