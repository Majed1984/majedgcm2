import { prisma } from "../db";

export async function getCronHealth() {
    const recentCronLogs = await prisma.auditLog.findMany({ where: { action: "CRON_JOB_STATE" }, orderBy: { createdAt: "desc" }, take: 100 });
    const definitions = [
      { name: "reconcile-dry-run", expectedIntervalMs: 86400000 },
      { name: "daily-backup", expectedIntervalMs: 86400000 },
      { name: "zatca-queue-sync", expectedIntervalMs: 900000 },
      { name: "fleet-maintenance-check", expectedIntervalMs: 86400000 },
      { name: "cleanup-consumed-tokens", expectedIntervalMs: 300000 },
      { name: "inventory-reconciliation", expectedIntervalMs: 86400000 },
    ];
    const activeTasks = await Promise.all(definitions.map(async task => {
      const log = await prisma.auditLog.findFirst({where:{action:"CRON_JOB_STATE",entityId:task.name},orderBy:{createdAt:"desc"}});
      let execution: any = null;
      try { execution = log ? JSON.parse(log.details || "{}") : null; } catch {}
      const age = log ? Date.now() - log.createdAt.getTime() : Infinity;
      const status = !execution ? "NEVER_OBSERVED" : age > task.expectedIntervalMs * 2 ? "STALE" : execution.state;
      return { ...task, status, schedulerStatus: "UNVERIFIED", lastExecution: execution };
    }));
    const pendingWhere = { OR: [{ zatcaClearanceStatus: "PENDING" }, { issuanceStatus: { in: ["SUBMITTED_ACCEPTED", "FAILED_RETRYABLE", "RECOVERY_REQUIRED"] } }] };
    const [pendingCount, oldest] = await Promise.all([prisma.financeInvoice.count({ where: pendingWhere }), prisma.financeInvoice.findFirst({ where: pendingWhere, orderBy: { createdAt: "asc" }, select: { createdAt: true } })]);
    return { queue: { pendingCount, oldestCreatedAt: oldest?.createdAt || null, oldestAgeMs: oldest ? Date.now() - oldest.createdAt.getTime() : 0 }, status: activeTasks.every(task => task.status === "SUCCEEDED") ? "HEALTHY" : "ATTENTION_REQUIRED", timestamp: new Date().toISOString(), activeTasks, recentExecutions: recentCronLogs };
}
