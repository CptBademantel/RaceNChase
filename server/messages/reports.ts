import type { ReportRequest } from '../../shared/protocol.ts';
import type { ParsersOf } from './form.ts';

export const reportsParsers: ParsersOf<ReportRequest> = {
  reportLine: (m) => Number.isSafeInteger(m.line) ? { type: 'reportLine', line: m.line as number } : null,
  reportNames: (m) => typeof m.code === 'string' ? { type: 'reportNames', code: m.code } : null,
  dismissReport: (m) => Number.isSafeInteger(m.id) ? { type: 'dismissReport', id: m.id as number } : null,
  deleteReported: (m) => Number.isSafeInteger(m.id) ? { type: 'deleteReported', id: m.id as number } : null,
};
