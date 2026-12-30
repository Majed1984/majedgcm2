import { accountingToday } from "../lib/accounting-date";

// Project dates are civil dates in the configured accounting timezone (default Asia/Riyadh).
export function portfolioDates(now = new Date()) {
  const day = (offset: number) => accountingToday(new Date(now.getTime() + offset * 86400000));
  return { today: day(0), through: day(14) };
}

export const planning = ["DRAFT", "PLANNED", "PLANNING", "NOT_STARTED"];
export const executing = ["ACTIVE", "IN_PROGRESS"];
export const terminal = ["ARCHIVED", "COMPLETED", "CLOSED", "CANCELLED"];

export function deadlineFilter(key: string, dates = portfolioDates()) {
  const status = { notIn: terminal };
  switch (key) {
    case "overdue": return { status, targetEndDate: { gt: "", lt: dates.today } };
    case "due": return { status, targetEndDate: { gte: dates.today, lte: dates.through } };
    case "undated": return { status, OR: [{targetEndDate:null}, {targetEndDate:""}] };
    default: return null;
  }
}

export const portfolioSelect = {
  id:true, code:true, title:true, projectManager:true, site:true, location:true,
  status:true, priority:true, progress:true, startDate:true, targetEndDate:true,
  estimatedCost:true, actualCost:true, contractValue:true, billingModel:true,
  client:{select:{name:true}}, contract:{select:{id:true,code:true,client:{select:{name:true}}}}
} as const;
