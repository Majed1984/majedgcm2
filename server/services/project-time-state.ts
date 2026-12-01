/** Native department decisions remain authoritative for project-linked time. */
export const effectiveProjectTimeWhere = {
  status: { not: 'REJECTED' },
  OR: [{ nativeTimesheetId: null }, { nativeTimesheet: { status: { not: 'REJECTED' } } }],
};
