// Gmail evidence rules shared by ingestion (sources/gmail-snapshots.ts), the connection graph and reports.
// Pure and structural so core/ imports no siblings; source adapters decode, these rules decide identity and eligibility.

interface GmailEvidenceRow {
  providerMessageId?: string; timestamp: string | null; direction: 'sent' | 'received' | 'unknown'; from: string | null;
  to: string[]; cc: string[]; bcc?: string[];
}
interface GmailEvidenceSource<Row extends GmailEvidenceRow = GmailEvidenceRow> {
  account: string | null; accountEvidence?: string; nativeProvenance?: unknown; observations: Row[];
}

// One observation per provider message ID; legacy rows without one fall back to their header facts.
function gmailMessageKey(row: GmailEvidenceRow) {
  return row.providerMessageId !== undefined ? `id:${row.providerMessageId}` :
    `row:${JSON.stringify([row.timestamp, row.direction, row.from, row.to, row.cc, row.bcc ?? []])}`;
}

// Only an owner-confirmed mailbox (or a legacy capture that predates account evidence) can support attribution.
function hasConfirmedGmailAccount(source: GmailEvidenceSource<GmailEvidenceRow>) {
  return source.account !== null && (source.accountEvidence === 'owner-confirmed' ||
    (source.accountEvidence === undefined && source.nativeProvenance === undefined));
}

// Unknown direction, date or sender stays unknown: such rows are kept as evidence but never counted.
function eligibleGmailRows<Row extends GmailEvidenceRow>(source: GmailEvidenceSource<Row>) {
  return hasConfirmedGmailAccount(source) ? source.observations.filter(
    (row): row is Row & { timestamp: string; from: string } =>
      row.direction !== 'unknown' && row.timestamp !== null && row.from !== null) : [];
}

export { gmailMessageKey, hasConfirmedGmailAccount, eligibleGmailRows };
export type { GmailEvidenceRow, GmailEvidenceSource };
