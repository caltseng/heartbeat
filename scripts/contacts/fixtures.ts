import { review } from './identity-review.ts';
export { tempFolder, runProcess } from '../fixtures.ts';

function mappingFixture(folder, collection, output, reason) {
  const request = { schemaVersion: 1, dataClass: 'synthetic', collection, output, reason };
  const inspect = () => review(request, folder, true);
  const apply = operations => {
    const current = inspect();
    return review({ ...request, expectedRevision: current.revision,
      collectionDigest: current.collectionDigest, operations }, folder);
  };
  return { inspect, apply };
}

export { mappingFixture };
