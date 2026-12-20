import express from "express";
import type { Server } from "node:http";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "./utils";
import { apiBoundary } from "./lib/api-boundary";
import { createHttpRuntime, sendRouteError } from "./lib/http-runtime";
import manpower from "./routes/manpower";
import fleet from "./routes/fleet";
import procurement from "./routes/procurement";
import materials from "./routes/materials";
import payroll from "./routes/payroll";
import contracts from "./routes/contracts";
import rfqs from "./routes/rfqs";
import proposals from "./routes/proposals";
import legacy from "./routes/api/index";

let server: Server;
let base: string;
const secret = "SECRET_DB_DETAIL";
beforeAll(async () => {
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    Object.assign(req, { user: { id: "test", role: "MD / Executive Director" } });
    next();
  });
  // Exercise handlers directly so the global redactor cannot hide a regression.
  for (const [name, router] of Object.entries({ fleet, procurement, materials, payroll, contracts, rfqs, proposals, legacy })) {
    app.use("/" + name, router);
  }
  app.use("/boundary", apiBoundary, fleet);
  app.use("/manpower", apiBoundary, manpower);
  app.use("/uncaught", apiBoundary, () => { throw new Error(secret); });
  app.post("/foreign-key", apiBoundary, async (_req, res, next) => {
    try {
      await prisma.projectMembership.create({data: {projectId: secret, userId: secret, assignedBy: "test"}});
      res.sendStatus(201);
    } catch (err) { next(err); }
  });
  app.use(createHttpRuntime().errorHandler);
  app.get("/business/:status", (req, res) => {
    const httpStatus = Number(req.params.status) || undefined;
    const err = Object.assign(new Error(httpStatus === 422 ? "Invalid quantity" : secret), { httpStatus });
    sendRouteError(res, req, err, err.httpStatus, "Request failed", () => ({ error: err.message }));
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  base = "http://127.0.0.1:" + address.port;
});
afterAll(() => { server?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

const cases = [
  ["/fleet/operators", prisma.worker, "findMany", "Failed to load fleet operators"],
  ["/procurement/suppliers", prisma.client, "findMany", "Failed to list suppliers"],
  ["/materials", prisma, "$transaction", "Failed to create material item."],
  ["/payroll/readiness", prisma.groupTimesheet, "count", "Failed to compute payroll readiness checklist"],
  ["/contracts/x/pdf", prisma.contract, "findUnique", "Failed to generate contract PDF"],
  ["/rfqs/x/messages", prisma.rfqMessage, "findMany", "Failed to load messages"],
  ["/proposals/x/pdf", prisma.proposal, "findUnique", "Failed to generate proposal PDF"],
  ["/legacy/procurement/requisitions/x", prisma.siteMaterialRequisition, "findUnique", "Failed to fetch requisition"],
  ["/manpower/workers/x", prisma.worker, "findUnique", "Failed to fetch worker details"],
  ["/boundary/operators", prisma.worker, "findMany", "Failed to load fleet operators"],
] as const;

it.each(cases)("redacts a Prisma exception at %s", async (url, delegate, method, error) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // The worker domain guard checks membership before the detail query.
  if (url === "/manpower/workers/x") vi.spyOn(prisma.worker, "findFirst").mockResolvedValueOnce({id:"x"} as any);
  const failure = new Error(secret);
  vi.spyOn(delegate as any, method).mockRejectedValueOnce(failure);
  const response = await fetch(base + url, url === "/materials" ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({name:"Test"}),
  } : {});
  const body = await response.text();
  expect(body).not.toContain(secret);
  expect(response.status, body).toBe(500);
  const requestId = response.headers.get("x-request-id");
  expect(requestId).toBeTruthy();
  expect(JSON.parse(body)).toEqual({error, requestId});
  expect(log).toHaveBeenCalledWith("[http_error]", expect.objectContaining({requestId}), failure);
});

it.each([["P2002",409],["P2003",409],["P2025",404],["P2034",409],["P1001",500]] as const)(
  "maps Prisma %s without exposing its diagnostic", async (code, status) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(prisma.worker, "findMany").mockRejectedValueOnce(Object.assign(new Error(secret), {code}));
    const response = await fetch(base + "/boundary/operators");
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body).toEqual({error:expect.any(String),requestId:expect.any(String)});
    expect(JSON.stringify(body)).not.toContain(secret);
  });

it.each(["missing","503","422"])("restricts business messages for status %s", async status => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await fetch(base + "/business/" + status);
  expect(response.status).toBe(status === "422" ? 422 : 500);
  expect(await response.json()).toEqual(status === "422" ? {error:"Invalid quantity"} :
    {error:"Request failed", requestId:expect.any(String)});
});

it("redacts unhandled exceptions through the API boundary", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await fetch(base + "/uncaught");
  expect(response.status).toBe(500);
  const requestId = response.headers.get("x-request-id");
  expect(requestId).toBeTruthy();
  expect(await response.json()).toEqual({error:"Unable to complete the request.", requestId});
});

it("returns a safe 409 for a real foreign-key violation", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await fetch(base + "/foreign-key", { method: "POST" });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({error:"This change conflicts with related records.", requestId:expect.any(String)});
  expect(log).toHaveBeenCalledWith("[http_error]", expect.anything(), expect.objectContaining({code:"P2003"}));
});
