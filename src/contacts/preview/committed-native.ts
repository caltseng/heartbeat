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

// Saved native metadata: committed outputs of earlier approved runs, reused without collecting again.
export function savedNativeRuns(requests: readonly string[]) {
  const runs = requests.map(file => {
    const native = readNativeRequest(file, true);
    return { file, native, ...committedNativeRun(native) };
  });
  return { runs, files: runs.flatMap(run => run.files),
    pinned: runs.flatMap(run => [run.file, committedNativeReceipt(run.native), ...run.files]),
    expiresAt: runs.map(run => run.native.retention.expiresAt).sort()[0] as string | undefined };
}
