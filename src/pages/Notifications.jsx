import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, Check, Settings as SettingsIcon } from 'lucide-react';
import { notificationService } from '../services/notificationService';
import { Card } from '../components/Card';
import { Button } from '../components/FormControls';
import { LoadingState, ErrorState, EmptyState } from '../components/States';

const KIND_LABELS = {
  daily_digest: { label: 'Daily Digest', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  evening_reminder: { label: 'Evening Reminder', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  announcement: { label: 'Announcement', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  test: { label: 'Test', cls: 'bg-gray-100 text-gray-700 border-gray-200' },
};

export default function Notifications() {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [filter, setFilter] = useState('all'); // 'all' | 'unread'
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await notificationService.getNotifications({ limit: 20 });
      setItems(res?.notifications || []);
      setUnreadCount(res?.unreadCount || 0);
      setHasMore(Boolean(res?.hasMore));
      setNextBefore(res?.nextBefore || null);
    } catch (err) {
      setError(err.message || 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitial();
    const onChanged = () => loadInitial();
    window.addEventListener('notifications-changed', onChanged);
    return () => window.removeEventListener('notifications-changed', onChanged);
  }, [loadInitial]);

  const handleLoadMore = async () => {
    if (!nextBefore || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await notificationService.getNotifications({ limit: 20, before: nextBefore });
      setItems((prev) => [...prev, ...(res?.notifications || [])]);
      setHasMore(Boolean(res?.hasMore));
      setNextBefore(res?.nextBefore || null);
    } catch (err) {
      alert(err.message || 'Failed to load more notifications.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleMarkRead = async (notif) => {
    if (!notif.isRead) {
      await notificationService.markRead(notif.id);
      setItems((prev) => prev.map((n) => (n.id === notif.id ? { ...n, isRead: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    }
  };

  const handleMarkAllRead = async () => {
    await notificationService.markAllRead();
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
  };

  const visibleItems = filter === 'unread' ? items.filter((n) => !n.isRead) : items;

  if (loading && items.length === 0) {
    return <LoadingState message="Loading notifications..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={loadInitial} />;
  }

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Notifications</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            {unreadCount > 0 ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'All caught up'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => navigate('/settings')}>
            <SettingsIcon size={14} /> Preferences
          </Button>
          <Button size="sm" onClick={handleMarkAllRead} disabled={unreadCount === 0}>
            <CheckCheck size={14} /> Mark all read
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {['all', 'unread'].map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              filter === f
                ? 'bg-indigo-600 text-white'
                : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
          >
            {f === 'all' ? 'All' : `Unread (${unreadCount})`}
          </button>
        ))}
      </div>

      <Card>
        {visibleItems.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
            description={
              filter === 'unread'
                ? 'You have read all of your notifications.'
                : 'Daily digests, evening reminders, and tracker announcements will appear here.'
            }
          />
        ) : (
          <div className="divide-y divide-gray-100">
            {visibleItems.map((n) => {
              const kindBadge = KIND_LABELS[n.kind] || KIND_LABELS.test;
              return (
                <div
                  key={n.id}
                  onClick={async () => {
                    await handleMarkRead(n);
                    if (n.link) navigate(n.link);
                  }}
                  className={`p-4 flex items-start justify-between gap-4 transition-colors ${
                    n.link ? 'cursor-pointer hover:bg-gray-50' : ''
                  } ${n.isRead ? 'bg-white' : 'bg-indigo-50/40'}`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <span
                      className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${
                        n.isRead ? 'bg-gray-200' : 'bg-indigo-600'
                      }`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${kindBadge.cls}`}>
                          {kindBadge.label}
                        </span>
                        <span className="text-xs text-gray-400">
                          {new Date(n.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-gray-900">{n.title}</p>
                      <p className="text-xs text-gray-600 whitespace-pre-line break-words">{n.body}</p>
                    </div>
                  </div>

                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkRead(n);
                      }}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 cursor-pointer"
                    >
                      <Check size={12} /> Mark read
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {hasMore && filter === 'all' && (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={handleLoadMore} loading={loadingMore}>
            Load older notifications
          </Button>
        </div>
      )}
    </div>
  );
}
