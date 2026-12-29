import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Bell, Check, Clock, ShieldCheck } from 'lucide-react';
import { formatSafe } from '../lib/dateUtils';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { useLanguage, translateTerm } from '../lib/i18n';
import { resolveNotificationTargetRoute } from '../lib/approvalRouting';
import { isRateLimited, markRateLimited } from '../lib/clientRequestCache';

export default function NotificationsPanel() {
  const { language, isRtl } = useLanguage();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);

  const lastFetchedAtRef = React.useRef(0);

  useEffect(() => {
    fetchNotifications(true);
    const interval = setInterval(() => {
      if (document.visibilityState !== "hidden") {
        fetchNotifications(true);
      }
    }, 120000);
    const onApprovalsUpdated = () => fetchNotifications(true);
    window.addEventListener("gcm:approvals-updated", onApprovalsUpdated);
    return () => {
      clearInterval(interval);
      window.removeEventListener("gcm:approvals-updated", onApprovalsUpdated);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    fetchNotifications(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const fetchNotifications = async (force = false) => {
    if (isRateLimited()) return;
    if (!force && Date.now() - lastFetchedAtRef.current < 15000) return;
    try {
      const res = await axios.get('/api/notifications');
      lastFetchedAtRef.current = Date.now();
      if (Array.isArray(res.data)) {
        setNotifications(res.data);
      } else {
        setNotifications([]);
      }
    } catch (err: any) {
      if (err?.response?.status === 429) {
        markRateLimited(err?.response?.headers?.["retry-after"]);
        return;
      }
      console.warn(err);
    }
  };

  const markAsRead = async (id: string) => {
    try {
      await axios.post(`/api/notifications/${id}/read`);
      setNotifications(notifications.map(n => n.id === id ? { ...n, isRead: true } : n));
    } catch (err) {
      console.warn(err);
    }
  };

  const markAllAsRead = async () => {
    try {
      await axios.post("/api/notifications/read-all");
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch (err) {
      console.warn(err);
    }
  };

  const openNotificationTarget = async (notif: any) => {
    const route = resolveNotificationTargetRoute(notif);
    if (!notif.isRead) {
      await markAsRead(notif.id);
    }
    if (route) {
      setOpen(false);
      navigate(route);
    }
  };

  const safeNotifications = Array.isArray(notifications) ? notifications : [];
  const unreadCount = safeNotifications.filter(n => !n.isRead).length;

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={isRtl ? "الإشعارات" : "Notifications"}
        aria-expanded={open}
        className="relative h-9 w-9 inline-flex items-center justify-center text-slate-500 hover:text-brand-purple hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
        onClick={() => setOpen(!open)}
      >
        <Bell size={17} />
        {unreadCount > 0 && (
          <span className="absolute top-2 end-2 w-2 h-2 bg-brand-purple rounded-full ring-2 ring-white" />
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            role="dialog"
            aria-label={isRtl ? "الإشعارات وطلبات الاعتماد" : "Notifications & Approvals"}
            className={clsx(
              "absolute end-0 mt-2 w-[min(22rem,calc(100vw-2rem))] sm:w-96 bg-white border border-brand-border shadow-lg rounded-xl z-50 overflow-hidden animate-fade-in"
            )}
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/80">
              <h3 className="text-xs font-semibold text-slate-800">
                {isRtl ? "الإشعارات وطلبات الاعتماد" : "Notifications & Approvals"}
              </h3>
              {unreadCount > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={markAllAsRead}
                    className="text-[11px] font-semibold text-slate-600 hover:text-brand-purple transition-colors cursor-pointer"
                  >
                    {isRtl ? "تحديد الكل كمقروء" : "Mark all read"}
                  </button>
                  <span className="text-[11px] font-semibold text-brand-purple bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-full tabular-nums">
                    {unreadCount} {isRtl ? "جديد" : "New"}
                  </span>
                </div>
              )}
            </div>
            <div className="max-h-96 overflow-y-auto">
              {safeNotifications.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 font-medium">
                  {isRtl ? "لا توجد إشعارات حالياً" : "No notifications"}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {safeNotifications.map(notif => {
                    const targetRoute = resolveNotificationTargetRoute(notif);
                    return (
                      <div
                        key={notif.id}
                        className={clsx(
                          "p-3.5 transition-colors",
                          !notif.isRead ? "bg-indigo-50/30" : "bg-white",
                          targetRoute && "hover:bg-slate-50"
                        )}
                      >
                        <div className="flex gap-2.5">
                          <div className="mt-1 shrink-0">
                            {notif.isRead ? (
                              <Check size={14} className="text-slate-400" />
                            ) : (
                              <div className="w-2 h-2 rounded-full bg-brand-purple mt-0.5" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className={clsx("text-xs font-semibold truncate", !notif.isRead ? "text-slate-900" : "text-slate-700")}>
                                {notif.title}
                              </p>
                              {notif.role && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-indigo-50 text-brand-purple border border-indigo-100 text-[10px] font-semibold">
                                  <ShieldCheck size={10} />
                                  {isRtl ? translateTerm(notif.role, language) : notif.role}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5 leading-snug">
                              {notif.message}
                            </p>
                            <div className="mt-1.5 flex items-center justify-between gap-2">
                              <p className="text-[11px] text-slate-400 flex items-center gap-1 tabular-nums">
                                <Clock size={11} />
                                {formatSafe(notif.createdAt, 'MMM d, h:mm a')}
                              </p>
                              {targetRoute && (
                                <button
                                  type="button"
                                  onClick={() => openNotificationTarget(notif)}
                                  className="text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer"
                                >
                                  {isRtl ? "فتح الطلب ←" : "Open request →"}
                                </button>
                              )}
                            </div>
                          </div>
                          {!notif.isRead && (
                            <button
                              type="button"
                              onClick={() => markAsRead(notif.id)}
                              className="text-[11px] font-semibold text-brand-purple hover:text-indigo-800 shrink-0 self-start px-2 py-1 bg-indigo-50 hover:bg-indigo-100 rounded-md transition-colors cursor-pointer"
                            >
                              {isRtl ? "مقروء" : "Read"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate("/dashboard/my?tab=approvals");
                }}
                className="text-xs font-semibold text-brand-purple hover:underline cursor-pointer"
              >
                {isRtl ? "فتح مركز الاعتمادات الموحد ←" : "Open Unified Approvals Center →"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
