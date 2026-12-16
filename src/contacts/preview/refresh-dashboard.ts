import { importContactCSV } from './contact-csv.ts';
import { runRefreshSheetCLI } from '../sheet/refresh-sheet.ts';

export const main = () => runRefreshSheetCLI(importContactCSV);
if (require.main === module) main();
