import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Bell, Check, Clock } from 'lucide-react';
import { formatSafe } from '../lib/dateUtils';
import { useLanguage } from '../lib/i18n';

export default function NotificationsPanel() {
  const { isRtl } = useLanguage();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 15000); // refresh every 15s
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
      <div 
        className="relative p-2 text-brand-text-secondary hover:text-brand-purple hover:bg-slate-50 rounded-lg transition-colors cursor-pointer shrink-0"
        onClick={() => setOpen(!open)}
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span className={`absolute top-1.5 ${isRtl ? 'left-1.5' : 'right-1.5'} w-2 h-2 bg-brand-purple rounded-full`}></span>
        )}
      </div>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)}></div>
          <div className={`absolute ${isRtl ? 'left-0' : 'right-0'} end-0 mt-2 w-80 bg-white border border-slate-200 shadow-xl rounded-xl z-50 overflow-hidden`}>
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Notifications</h3>
              {unreadCount > 0 && (
                <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">{unreadCount} New</span>
              )}
            </div>
            <div className="max-h-96 overflow-y-auto">
              {safeNotifications.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500 font-medium">
                  No notifications
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {safeNotifications.map(notif => (
                    <div key={notif.id} className={`p-4 transition-colors ${!notif.isRead ? 'bg-indigo-50/30' : 'bg-white'}`}>
                      <div className="flex gap-3">
                        <div className="mt-0.5 shrink-0">
                          {notif.isRead ? (
                            <Check size={14} className="text-slate-400" />
                          ) : (
                            <div className="w-2 h-2 rounded-full bg-indigo-600 mt-1"></div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className={`text-xs font-bold truncate ${!notif.isRead ? 'text-slate-900' : 'text-slate-700'}`}>
                            {notif.title}
                          </p>
                          <p className="text-[11px] font-medium text-slate-500 mt-0.5 leading-snug">
                            {notif.message}
                          </p>
                          <p className="text-[10px] font-bold text-slate-400 mt-2 flex items-center gap-1">
                            <Clock size={10} />
                            {formatSafe(notif.createdAt, 'MMM d, h:mm a')}
                          </p>
                        </div>
                        {!notif.isRead && (
                          <button 
                            onClick={() => markAsRead(notif.id)}
                            className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 shrink-0 self-start mt-0.5 px-2 py-1 bg-indigo-50 hover:bg-indigo-100 rounded transition-colors"
                          >
                            Mark Read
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
