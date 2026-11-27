import { useState, useEffect } from "react";
import { History, CheckCircle2, Clock, ShieldCheck, AlertCircle, User, ArrowRight } from "lucide-react";
import { formatSafe } from "../../../lib/dateUtils";
import { apiFetch } from "../../../lib/apiFetch";

interface TimelineEvent {
  id: string;
  timestamp: string | Date;
  title: string;
  description: string;
  actor: string;
  type: "CREATE" | "STATUS_CHANGE" | "APPROVAL" | "ASSIGNMENT" | "SYSTEM";
}

export default function TimelineTab({ requirementId }: { requirementId: string }) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTimeline = async () => {
      try {
        setLoading(true);

        // Fetch requirement lifecycle data and audit logs in parallel
        const [reqRes, auditRes] = await Promise.all([
          apiFetch(`/api/manpower/requirements/${requirementId}`),
          apiFetch(`/api/audit?entityId=${requirementId}`).catch(() => null),
        ]);

        const timelineList: TimelineEvent[] = [];

        if (reqRes.ok) {
          const reqData = await reqRes.json();

          if (reqData.created_at) {
            timelineList.push({
              id: "evt-create",
              timestamp: reqData.created_at,
              title: "Requirement Created",
              description: `Draft requirement created with ${reqData.lines?.length || 0} trade specification lines.`,
              actor: reqData.requested_by || "System",
              type: "CREATE",
            });
          }

          if (reqData.submitted_at) {
            timelineList.push({
              id: "evt-submit",
              timestamp: reqData.submitted_at,
              title: "Submitted for Resource Approval",
              description: "Sent for client and technical director review.",
              actor: reqData.submitted_by || "Coordinator",
              type: "STATUS_CHANGE",
            });
          }

          if (reqData.approved_at) {
            timelineList.push({
              id: "evt-approve",
              timestamp: reqData.approved_at,
              title: "Requirement Approved",
              description: `Approved for staffing and site mobilization. Priority: ${reqData.priority || "MEDIUM"}.`,
              actor: reqData.approved_by || "Operations Director",
              type: "APPROVAL",
            });
          }

          if (reqData.rejected_at) {
            timelineList.push({
              id: "evt-reject",
              timestamp: reqData.rejected_at,
              title: "Requirement Rejected",
              description: reqData.rejection_reason || "Returned for revisions.",
              actor: reqData.rejected_by || "Approver",
              type: "STATUS_CHANGE",
            });
          }

          if (reqData.deployment_groups?.length > 0) {
            reqData.deployment_groups.forEach((dg: any) => {
              timelineList.push({
                id: `evt-dg-${dg.id}`,
                timestamp: dg.created_at,
                title: `Deployment Group Created: ${dg.code}`,
                description: `Created site mobilization group "${dg.name}" with status ${dg.status}.`,
                actor: dg.created_by || "Planner",
                type: "ASSIGNMENT",
              });
            });
          }
        }

        if (auditRes && auditRes.ok) {
          const auditLogs = await auditRes.json();
          if (Array.isArray(auditLogs)) {
            auditLogs.forEach((log: any) => {
              timelineList.push({
                id: `evt-audit-${log.id}`,
                timestamp: log.createdAt,
                title: log.action ? log.action.toUpperCase() : "Audit Log",
                description: log.details || "Action recorded on requirement.",
                actor: log.userRole || "User",
                type: "SYSTEM",
              });
            });
          }
        }

        // Sort chronologically descending (newest first)
        timelineList.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

        setEvents(timelineList);
      } catch (err) {
        console.error("Failed to load requirement timeline", err);
      } finally {
        setLoading(false);
      }
    };

    if (requirementId) {
      fetchTimeline();
    }
  }, [requirementId]);

  const getEventBadge = (type: TimelineEvent["type"]) => {
    switch (type) {
      case "APPROVAL":
        return { bg: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: ShieldCheck };
      case "STATUS_CHANGE":
        return { bg: "bg-blue-50 text-blue-700 border-blue-200", icon: Clock };
      case "ASSIGNMENT":
        return { bg: "bg-purple-50 text-purple-700 border-purple-200", icon: User };
      case "CREATE":
        return { bg: "bg-indigo-50 text-indigo-700 border-indigo-200", icon: CheckCircle2 };
      default:
        return { bg: "bg-slate-50 text-slate-700 border-slate-200", icon: History };
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex justify-between items-center">
        <div>
          <h3 className="font-bold text-slate-900">Audit & Lifecycle Timeline</h3>
          <p className="text-sm text-slate-500">
            Chronological audit trail of approvals, assignments, and status transitions for Requirement #{requirementId.slice(0, 8)}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200">
          <History size={14} className="text-indigo-600" />
          {events.length} Historical Event{events.length !== 1 ? "s" : ""}
        </div>
      </div>

      {/* Timeline Stream */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
        {loading ? (
          <div className="p-8 text-center text-slate-500 text-sm">Loading requirement timeline...</div>
        ) : events.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-16 h-16 bg-slate-100 text-slate-400 rounded-full flex items-center justify-center mx-auto mb-4">
              <History size={32} />
            </div>
            <h4 className="font-bold text-slate-800">No Historical Records Found</h4>
            <p className="text-sm text-slate-500 mt-1">Actions performed on this requirement will be logged here.</p>
          </div>
        ) : (
          <div className="relative border-l-2 border-indigo-100 ml-4 pl-6 space-y-6">
            {events.map((evt, idx) => {
              const { bg, icon: IconComponent } = getEventBadge(evt.type);
              return (
                <div key={evt.id || idx} className="relative group">
                  {/* Timeline bullet icon */}
                  <div className="absolute -left-[35px] top-1 w-6 h-6 rounded-full bg-white border-2 border-indigo-500 flex items-center justify-center shadow-sm">
                    <div className="w-2 h-2 rounded-full bg-indigo-600" />
                  </div>

                  <div className="bg-slate-50 hover:bg-indigo-50/40 transition-colors p-4 rounded-xl border border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${bg}`}>
                          <IconComponent size={12} />
                          {evt.type}
                        </span>
                        <h4 className="font-bold text-slate-900 text-sm">{evt.title}</h4>
                      </div>
                      <span className="text-xs text-slate-400 font-mono">
                        {formatSafe(evt.timestamp, "MMM d, yyyy · HH:mm:ss")}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">{evt.description}</p>

                    <div className="flex items-center gap-1.5 text-xs text-slate-500 pt-1">
                      <User size={12} className="text-slate-400" />
                      <span>Action by:</span>
                      <span className="font-semibold text-slate-700">{evt.actor}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
