import {it,expect} from "vitest";
import {portfolioDates} from "./services/project-portfolio";
import {scheduleScale,portfolioCsv,deadline,type PortfolioProject} from "../src/components/projects/portfolio";

it("uses the Saudi calendar across midnight and year-end",()=>{
  const dates=portfolioDates(new Date("2026-12-31T21:00:00Z"));
  expect(dates).toEqual({today:"2027-01-01",through:"2027-01-15"});
  const project={status:"ACTIVE",targetEndDate:dates.through} as PortfolioProject;
  expect(deadline(project,dates.today,dates.through)).toBe("due");
  expect(deadline({...project,status:"CLOSED",targetEndDate:"2026-01-01"},dates.today,dates.through)).toBe("finished");
});
it("uses one schedule scale and does not invent missing dates",()=>{
  const range=scheduleScale([{startDate:"2026-01-01",targetEndDate:"2026-01-11"} as PortfolioProject],"2026-01-06");
  expect(range.position("2026-01-06")).toBe(50);
  expect(range.position(undefined)).toBeNaN();
  expect(scheduleScale([],"2026-01-06").position("2026-01-06")).toBe(0);
});
it("quotes spreadsheet fields and omits restricted amounts",()=>{
  const fixture=[{code:"=1+2",title:'Civil, "Phase A"',actualCost:65917} as PortfolioProject];
  expect(portfolioCsv(fixture,false)).toContain("'=1+2");
  expect(portfolioCsv(fixture,false)).toContain('Civil, ""Phase A""');
  expect(portfolioCsv(fixture,false)).not.toContain("65917");
  expect(portfolioCsv(fixture,true)).toContain("65917");
});
