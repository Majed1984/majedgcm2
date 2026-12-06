import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Bell, Check, Clock } from 'lucide-react';
import { format } from 'date-fns';
import clsx from 'clsx';
import { useLanguage } from '../lib/i18n';

export default function NotificationsPanel() {
  const { isRtl } = useLanguage();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 15000);
    return () => clearInterval(interval);
  }, []);

  const fetchNotifications = async () => {
    try {
      const res = await axios.get('/api/notifications');
      if (Array.isArray(res.data)) {
        setNotifications(res.data);
      } else {
        setNotifications([]);
      }
    } catch (err) {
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
          <span className="absolute top-2 right-2 w-2 h-2 bg-brand-purple rounded-full ring-2 ring-white" />
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className={clsx(
              "absolute mt-2 w-80 bg-white border border-brand-border shadow-lg rounded-xl z-50 overflow-hidden animate-fade-in",
              isRtl ? "left-0" : "right-0"
            )}
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/80">
              <h3 className="text-xs font-semibold text-slate-800">
                {isRtl ? "الإشعارات" : "Notifications"}
              </h3>
              {unreadCount > 0 && (
                <span className="text-[11px] font-semibold text-brand-purple bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-full tabular-nums">
                  {unreadCount} {isRtl ? "جديد" : "New"}
                </span>
              )}
            </div>
            <div className="max-h-96 overflow-y-auto">
              {safeNotifications.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 font-medium">
                  {isRtl ? "لا توجد إشعارات حالياً" : "No notifications"}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {safeNotifications.map(notif => (
                    <div key={notif.id} className={clsx("p-3.5 transition-colors", !notif.isRead ? "bg-indigo-50/30" : "bg-white")}>
                      <div className="flex gap-2.5">
                        <div className="mt-1 shrink-0">
                          {notif.isRead ? (
                            <Check size={14} className="text-slate-400" />
                          ) : (
                            <div className="w-2 h-2 rounded-full bg-brand-purple mt-0.5" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className={clsx("text-xs font-semibold truncate", !notif.isRead ? "text-slate-900" : "text-slate-700")}>
                            {notif.title}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5 leading-snug">
                            {notif.message}
                          </p>
                          <p className="text-[11px] text-slate-400 mt-1.5 flex items-center gap-1 tabular-nums">
                            <Clock size={11} />
                            {format(new Date(notif.createdAt), 'MMM d, h:mm a')}
                          </p>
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
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
