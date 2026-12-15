// Attendance is a calendar day, while mobilization and release are timestamps.
// Both boundary days count, including transfers within the same day.
export function coversWorkDay(record: any, workDate: Date) {
  if (!record?.start_date) return false;
  const iso = workDate.toISOString().slice(0, 10);
  return record.start_date.toISOString().slice(0, 10) <= iso &&
    [record.end_date, record.released_at, record.actual_end_date]
      .every(end => !end || end.toISOString().slice(0, 10) >= iso);
}

export function datedCrewMember(group: any, assignment: any, workerId: string, workDate: Date) {
  if (assignment?.worker_id !== workerId || assignment.deployment_group_id !== group.id ||
      assignment.manpower_requirement_id !== group.manpower_requirement_id ||
      !coversWorkDay(assignment, workDate) || !coversWorkDay(group, workDate)) return;
  return group.workers.find((member: any) => member.worker_id === workerId &&
    member.worker_assignment_id === assignment.id && coversWorkDay(member, workDate));
}
