import { useEffect, useState } from 'react'
import {
  Bell, AlertTriangle, Clock, PackageX, Check,
  CheckCheck, Trash2, X,
} from 'lucide-react'
import api from '../services/api'

type Notification = {
  id: number
  title: string
  message: string
  type: string
  is_read: boolean
  created_at: string
}

type UnreadCount = {
  unread_count: number
}

function Notifications() {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [unreadCount, setUnreadCount] = useState(0)
  const [actionLoading, setActionLoading] = useState(false)

  const loadNotifications = async () => {
    try {
      const [notificationResponse, countResponse] = await Promise.all([
        api.get('/notifications/'),
        api.get<UnreadCount>('/notifications/unread-count'),
      ])

      setNotifications(notificationResponse.data)
      setUnreadCount(countResponse.data.unread_count)
      setError('')
    } catch {
      setError('Could not load notifications. Please check your backend.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadNotifications()
  }, [])

  const markAsRead = async (id: number) => {
    try {
      await api.put(`/notifications/${id}/read`)
      await loadNotifications()
      window.dispatchEvent(new Event('notifications-updated'))
    } catch {
      setError('Could not mark notification as read.')
    }
  }

  const markAllAsRead = async () => {
    setActionLoading(true)

    try {
      await api.put('/notifications/read-all')
      await loadNotifications()
      window.dispatchEvent(new Event('notifications-updated'))
    } catch {
      setError('Could not mark all notifications as read.')
    } finally {
      setActionLoading(false)
    }
  }

  const deleteNotification = async (id: number) => {
    try {
      await api.delete(`/notifications/${id}`)
      await loadNotifications()
      window.dispatchEvent(new Event('notifications-updated'))
    } catch {
      setError('Could not delete notification.')
    }
  }

  const getIcon = (type: string) => {
    if (type === 'out_of_stock') return PackageX
    if (type === 'low_stock') return AlertTriangle
    if (type === 'expired') return X
    if (type === 'expiring_soon') return Clock
    return Bell
  }

  const getStyle = (type: string) => {
    if (type === 'out_of_stock' || type === 'expired') {
      return 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400'
    }

    if (type === 'low_stock' || type === 'expiring_soon') {
      return 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400'
    }

    return 'bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400'
  }

  const formatDate = (value: string) => {
    const date = new Date(value)

    if (Number.isNaN(date.getTime())) return value

    return date.toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
  }

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-500">
        Loading notifications...
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Notifications</h2>
          <p className="mt-1 text-sm text-slate-500">
            Stay updated about your household inventory.
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-5 flex items-center justify-between rounded-xl bg-red-50 p-4 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError('')}
            aria-label="Dismiss error"
          >
            <X size={17} />
          </button>
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Total Notifications</p>
          <p className="mt-2 text-3xl font-bold">{notifications.length}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Unread Notifications</p>
          <p className="mt-2 text-3xl font-bold text-green-600">
            {unreadCount}
          </p>
        </div>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 md:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold">Recent Activity</h3>
            <p className="mt-1 text-xs text-slate-500">
              Inventory alerts and updates
            </p>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void markAllAsRead()}
              disabled={actionLoading}
              className="flex cursor-pointer items-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
            >
              <CheckCheck size={17} />
              Mark all as read
            </button>
          )}
        </div>

        <div className="space-y-3">
          {notifications.map(notification => {
            const Icon = getIcon(notification.type)

            return (
              <div
                key={notification.id}
                className={`flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-start ${
                  notification.is_read
                    ? 'border-slate-200 dark:border-slate-800'
                    : 'border-green-200 bg-green-50/50 dark:border-green-900 dark:bg-green-950/20'
                }`}
              >
                <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${getStyle(notification.type)}`}>
                  <Icon size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-semibold">{notification.title}</h4>

                    {!notification.is_read && (
                      <span className="rounded-full bg-green-100 px-2 py-1 text-xs font-semibold text-green-700 dark:bg-green-950 dark:text-green-400">
                        New
                      </span>
                    )}
                  </div>

                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {notification.message}
                  </p>

                  <p className="mt-2 text-xs text-slate-400">
                    {formatDate(notification.created_at)}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {!notification.is_read && (
                    <button
                      type="button"
                      onClick={() => void markAsRead(notification.id)}
                      title="Mark as read"
                      aria-label="Mark notification as read"
                      className="rounded-lg p-2 text-green-700 hover:bg-green-100 dark:text-green-400 dark:hover:bg-green-950"
                    >
                      <Check size={19} />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void deleteNotification(notification.id)}
                    title="Delete notification"
                    aria-label="Delete notification"
                    className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              </div>
            )
          })}

          {notifications.length === 0 && (
            <div className="py-14 text-center">
              <Bell size={38} className="mx-auto mb-4 text-slate-300" />
              <h4 className="font-semibold">You're all caught up!</h4>
              <p className="mt-2 text-sm text-slate-500">
                No notifications available right now.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

export default Notifications