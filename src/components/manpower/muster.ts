import { apiFetch } from "../../lib/apiFetch";
export interface DayCell {
  status: "UNRECORDED" | "LATE" | "HALF_DAY" | "PRESENT" | "ABSENT" | "ON_LEAVE" | "REST_DAY" | "SICK";
  regular_hours: number;
  overtime_hours: number;
  dirty?: boolean;
  note?: string;
}

export const STATUS_META: Record<
  DayCell["status"],
  { short: string; label: string; badgeClass: string; zeroHours: boolean }
> = {
  UNRECORDED: { short: "–", label: "Unrecorded", badgeClass: "bg-white text-slate-500 border-slate-200", zeroHours: true },
  LATE: { short: "LT", label: "Late", badgeClass: "bg-orange-50 text-orange-800 border-orange-200", zeroHours: false },
  HALF_DAY: { short: "½", label: "Half day", badgeClass: "bg-sky-50 text-sky-800 border-sky-200", zeroHours: false },
  PRESENT: {
    short: "P",
    label: "Present",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    zeroHours: false,
  },
  ABSENT: {
    short: "A",
    label: "Absent",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    zeroHours: true,
  },
  ON_LEAVE: {
    short: "L",
    label: "On Leave",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    zeroHours: true,
  },
  REST_DAY: {
    short: "R",
    label: "Rest Day",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    zeroHours: true,
  },
  SICK: {
    short: "S",
    label: "Sick",
    badgeClass: "bg-purple-50 text-purple-700 border-purple-200",
    zeroHours: true,
  },
};

export const STATUS_CYCLE: DayCell["status"][] = [
  "PRESENT",
  "REST_DAY",
  "ABSENT",
  "ON_LEAVE",
  "SICK",
  "LATE",
  "HALF_DAY",
];


export const blankCell = (): DayCell => ({status:"UNRECORDED",regular_hours:0,overtime_hours:0,dirty:false});

  async function pages(role:string,route:string, roster:boolean) {
    const rows:any[]=[];
    let group:any;
    for (let page=1;;page++) {
      const res=await apiFetch(route+page,{headers:{"x-user-role":role}});
      if (!res.ok) throw Error("Unable to load the full crew or attendance history. Refresh before editing.");
      const data=await res.json();
      group ??= data;
      const items=roster ? data.workers : data.items;
      const total=roster ? data.rosterWindow?.total : data.total;
      if (!Array.isArray(items) || !Number.isInteger(total) || (!items.length && rows.length < total))
        throw Error("Incomplete attendance data. Refresh before editing.");
      rows.push(...items);
      if (rows.length >= total) {
        if (rows.length !== total || new Set(rows.map(r=>r.id)).size !== total)
          throw Error("Attendance changed. Refresh before editing.");
        return {rows,group};
      }
    }
  }

export async function loadGroups(role:string, filter="") {
  return (await pages(role,"/api/manpower/deployment-groups?pageSize=100"+filter+"&page=",false)).rows;
}

export async function loadMuster(groupId:string, days:string[], role:string) {
  const id = encodeURIComponent(groupId);
  const [roster,attendance]=await Promise.all([
    pages(role,"/api/manpower/deployment-groups/"+id+"?rosterPage=",true),
    pages(role,"/api/manpower/attendance?deployment_group_id="+id+"&start_date="+days[0]+"&end_date="+days.at(-1)+"&pageSize=100&page=",false)
  ]);
  const grid:Record<string,Record<string,DayCell>>={};
  const members=new Map<string,any>();
  const recorded=new Set(attendance.rows.map(record=>record.worker_id));
  for (const member of roster.rows) {
    const worker=member.worker_id;
    if (member.status!=="ACTIVE" && !recorded.has(worker)) continue;
    if (!members.has(worker) || member.status==="ACTIVE") members.set(worker,member);
    grid[worker] ??= Object.fromEntries(days.map(day=>[day,blankCell()]));
  }
  for (const record of attendance.rows) {
    const worker=record.worker_id;
    const date=record.work_date.slice(0,10);
    const status=String(record.attendance_status).toUpperCase();
    if (!grid[worker]?.[date] || grid[worker][date].status!=="UNRECORDED" ||
        !STATUS_CYCLE.includes(status as DayCell["status"]))
      throw Error("Review the attendance record for "+date+" before editing this period.");
    grid[worker][date]={status:status as DayCell["status"],regular_hours:record.regular_hours,overtime_hours:record.overtime_hours,note:record.supervisor_notes,dirty:false};
  }
  return {group:{...roster.group,workers:[...members.values()]}, grid};
}

export function changedAttendance(grid:Record<string,Record<string,DayCell>>) {
  return Object.entries(grid).flatMap(([worker_id,days])=>Object.entries(days)
    .filter(([,cell])=>cell.dirty && cell.status!=="UNRECORDED")
    .map(([work_date,cell])=>({worker_id,work_date,attendance_status:cell.status,
      regular_hours:cell.regular_hours,overtime_hours:cell.overtime_hours})));
}
