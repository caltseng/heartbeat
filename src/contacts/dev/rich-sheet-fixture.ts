import assert from 'node:assert/strict';
import { populated, type BoundedRange, type RichTab, type SheetV2Adapter, type SheetWrite,
  type WorkbookPin } from '../sheet/v2-workbook.ts';

export class RichSheetFixture implements SheetV2Adapter {
  dataClass: unknown = 'synthetic';
  capabilities = { richRanges: true, ownedWrites: true, maintenanceWindow: true };
  revision = 1;
  schema: string;
  readonly reads: string[][] = [];
  readonly writes: SheetWrite[][] = [];
  tabs: RichTab[];
  afterWrite?: (writes: readonly SheetWrite[]) => void;
  shiftResponse = false;
  constructor(tabs: RichTab[], private workbook: WorkbookPin, private time: string) {
    this.tabs = structuredClone(tabs);
    this.schema = workbook.schemaDigest;
  }
  schemaDigest() { return this.schema; }
  manifest() {
    return { dataClass: this.dataClass, spreadsheetId: this.workbook.spreadsheetId, observedAt: this.time, revision: this.revision,
      tabs: this.tabs.map(({ id, title, marker: mark }) => ({ id, title, marker: mark })) };
  }
  tab(id: string) {
    const tab = this.tabs.find(tab => tab.id === id);
    assert.ok(tab, `Missing synthetic tab ${id}.`);
    return tab;
  }
  readRanges(ranges: readonly BoundedRange[]) {
    this.reads.push(ranges.map(range => range.sheetId));
    return ranges.map(range => {
      const tab = this.tab(range.sheetId);
      return structuredClone({ ...tab, range: this.shiftResponse ? { ...range, maxRows: range.maxRows - 1 } : range,
        hasOutsideData: tab.rows.some((row, i) => i >= range.maxRows ? row.some(populated) :
          row.slice(range.maxColumns).some(populated)),
        rows: tab.rows.slice(0, range.maxRows).map(row => row.slice(0, range.maxColumns)) });
    });
  }
  edit(edit: () => void) { edit(); this.revision++; }
  write(writes: readonly SheetWrite[]) {
    this.writes.push([...structuredClone(writes)]);
    this.edit(() => {
      for (const write of writes) {
        if (write.kind === 'add') this.tabs.push(structuredClone(write.tab));
        if (write.kind === 'archive') this.tab(write.sheetId).layout.archive =
          { label: 'Legacy archive (not authoritative)', protected: true };
        if (write.kind === 'generated') {
          const tab = this.tab(write.sheetId);
          for (const [i, values] of write.values.entries()) {
            assert.equal(values.length, write.width);
            const cells = tab.rows[i + 1] ?? [];
            values.forEach((value, j) => { cells[j] = { ...cells[j], value }; });
            tab.rows[i + 1] = cells;
          }
        }
      }
    });
    this.afterWrite?.(writes);
  }
}
