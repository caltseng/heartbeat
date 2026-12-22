import fs from 'node:fs';
import path from 'node:path';
import { decodeJSON, isDigest, readPrivateFile, requireValue } from '../core/lib.ts';
import { RECEIPT_KIND } from '../protected/native-meta-run.ts';
import { nativeProjectionName, parseRunRequest, type RunRequest } from '../protected/run-request.ts';
import { treeHashes } from './private-refresh-publish.ts';

export function readNativeRequest(file: string, committedOutputs = false) {
  return parseRunRequest(readPrivateFile(file, 64 * 1024, 'Choose a bounded protected request.'), 'private', new Date(),
    { committedOutputs });
}

export const committedNativeReceipt = (native: RunRequest) => path.join(native.outputRoot, 'run', 'run-receipt.json');

// The committed outputs of exactly this approved protected request, checked against its receipt. Nothing is collected here.
export function committedNativeRun(native: RunRequest) {
  const run = path.join(native.outputRoot, 'run');
  const receipt = decodeJSON(readPrivateFile(committedNativeReceipt(native), 16 * 1024 * 1024,
    'Choose a bounded protected receipt.'), 'Protected receipt') as {
    schemaVersion?: number; kind?: string; dataClass?: string; requestDigest?: string; status?: string;
    outputs?: { file: string; sha256: string }[];
  } | null;
  const tree = treeHashes(run);
  requireValue(receipt?.schemaVersion === 1 && receipt.kind === RECEIPT_KIND && receipt.dataClass === 'private' &&
    receipt.requestDigest === native.requestDigest && receipt.status === 'committed' &&
    Array.isArray(receipt.outputs) && receipt.outputs.length === native.inputs.length && native.inputs.every(({ profile }) => {
      const file = nativeProjectionName(profile);
      return receipt.outputs!.some(output => output?.file === file && isDigest(output.sha256) && tree[file] === output.sha256);
    }),
  'Protected output does not match this exact request.', 'refresh_native_receipt_mismatch');
  return { run, tree, files: native.inputs.map(({ profile }) => path.join(run, nativeProjectionName(profile))) };
}

export const hasCommittedNativeRun = (native: RunRequest) => fs.existsSync(committedNativeReceipt(native));

const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

// Saved native metadata: committed outputs of earlier approved runs, reused without collecting again. A selection names
// the receipted outputs the saved recipe used, in its order; other outputs of those runs stay verified but unread.
export function savedNativeRuns(requests: readonly string[], selected?: readonly string[]) {
  const runs = requests.map(file => {
    const native = readNativeRequest(file, true);
    return { file, native, ...committedNativeRun(native) };
  });
  const all = runs.flatMap(run => run.files);
  const files = selected === undefined ? all : selected.map(file => all.find(output => samePath(output, path.resolve(file))));
  requireValue(files.every(file => file !== undefined) && new Set(files).size === files.length &&
    runs.every(run => run.files.some(file => files.includes(file))),
  'Each selected output must be a distinct receipted output of sources.nativeMetaRuns, and each run must supply one.',
  'refresh_native_receipt_mismatch');
  const chosen = files as string[];
  return { runs, files: chosen,
    pinned: [...runs.flatMap(run => [run.file, committedNativeReceipt(run.native)]), ...chosen],
    expiresAt: runs.map(run => run.native.retention.expiresAt).sort()[0] as string | undefined };
}
