import apiClient from './apiClient';

function emitNotificationsChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('notifications-changed'));
  }
}

export const notificationService = {
  getNotifications: ({ limit = 20, before } = {}) => {
    const params = new URLSearchParams();
    if (limit) params.set('limit', String(limit));
    if (before) params.set('before', String(before));
    const qs = params.toString();
    return apiClient(qs ? `/notifications?${qs}` : '/notifications', { method: 'GET' });
  },

  getUnreadCount: () => apiClient('/notifications/unread-count', { method: 'GET' }),

  markRead: async (id) => {
    const res = await apiClient(`/notifications/${id}/read`, { method: 'POST' });
    emitNotificationsChanged();
    return res;
  },

  markAllRead: async () => {
    const res = await apiClient('/notifications/read-all', { method: 'POST' });
    emitNotificationsChanged();
    return res;
  },

  getPrefs: () => apiClient('/notification-prefs', { method: 'GET' }),

  updatePrefs: (prefs) =>
    apiClient('/notification-prefs', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }),

  getDiscordPrefs: () => apiClient('/discord-prefs', { method: 'GET' }),

  updateDiscordPrefs: (prefs) =>
    apiClient('/discord-prefs', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }),
};
