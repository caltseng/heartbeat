// A gwscli read that exits cleanly may still print a notice, such as a token refresh after an idle gap.
// Only its class is ever reported, never its text, so no account or Sheet detail is exposed.
export function stderrClass(stderr: string): 'auth' | 'access' | 'other' {
  if (/sign.?in|log.?in|auth|credential|token|unauthenti|\b401\b/i.test(stderr)) return 'auth';
  return /permission|forbidden|\b403\b|not found|\b404\b/i.test(stderr) ? 'access' : 'other';
}
export type Notice = (kind: ReturnType<typeof stderrClass>) => void;
export const reportNotice: Notice = kind =>
  void process.stderr.write(`gwscli printed a notice (${kind}) on a successful read; its output is not shown.\n`);
