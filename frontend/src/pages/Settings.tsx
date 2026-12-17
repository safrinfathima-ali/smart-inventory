import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  User, Lock, Bell, Palette, Database, LogOut, Trash2, Download, Upload,
  Save, Shield,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import api from '../services/api'

type Section = 'profile' | 'security' | 'appearance' | 'notifications' | 'data' | 'account'

export default function Settings() {
  const {
    user,
    updateProfile,
    changePassword,
    updateSettings,
    logout,
    deleteAccount,
  } = useAuth()

  const [section, setSection] = useState<Section>('profile')
  const [name, setName] = useState(user?.name || '')
  const [preview, setPreview] = useState<string | null>(user?.profile_picture || null)
  const [currentPw, setCurrentPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const restoreRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setName(user?.name || '')
    setPreview(user?.profile_picture || null)
  }, [user])

  const showMsg = (msg: string) => {
    setMessage(msg)
    setError('')
    setTimeout(() => setMessage(''), 3000)
  }
  const showErr = (msg: string) => {
    setError(msg)
    setMessage('')
  }

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await updateProfile({ name: name.trim(), profile_picture: preview })
      showMsg('Profile updated')
    } catch {
      showErr('Could not update profile')
    } finally {
      setBusy(false)
    }
  }

  const onAvatar = (file: File | null) => {
    if (!file) return
    if (file.size > 500_000) {
      showErr('Image must be under 500 KB')
      return
    }
    const reader = new FileReader()
    reader.onload = () => setPreview(reader.result as string)
    reader.readAsDataURL(file)
  }

  const savePassword = async (e: FormEvent) => {
    e.preventDefault()
    if (newPw !== confirmPw) {
      showErr('New passwords do not match')
      return
    }
    if (newPw.length < 8) {
      showErr('Password must be at least 8 characters')
      return
    }
    setBusy(true)
    try {
      await changePassword(currentPw, newPw)
      setCurrentPw('')
      setNewPw('')
      setConfirmPw('')
      showMsg('Password changed')
    } catch {
      showErr('Current password is incorrect or request failed')
    } finally {
      setBusy(false)
    }
  }

  const setTheme = async (theme: 'light' | 'dark' | 'system') => {
    try {
      await updateSettings({ theme })
      showMsg('Theme saved')
    } catch {
      showErr('Could not save theme')
    }
  }

  const toggleNotify = async (
    key: 'notify_low_stock' | 'notify_expiry' | 'notify_shopping',
    value: boolean
  ) => {
    try {
      await updateSettings({ [key]: value })
      showMsg('Notification preference saved')
    } catch {
      showErr('Could not save preference')
    }
  }

  const exportPdf = async () => {
    setBusy(true)
    try {
      const res = await api.get('/backup/export-pdf', { responseType: 'blob' })
      const blob = new Blob([res.data], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `smart-inventory-backup-${new Date().toISOString().slice(0, 10)}.pdf`
      a.click()
      URL.revokeObjectURL(url)
      showMsg('PDF backup downloaded — you can open it in any PDF reader')
    } catch {
      showErr('PDF export failed')
    } finally {
      setBusy(false)
    }
  }

  const exportJsonForRestore = async () => {
    setBusy(true)
    try {
      const res = await api.get('/backup/export')
      const blob = new Blob([JSON.stringify(res.data, null, 2)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `smart-inventory-restore-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      showMsg('Restore file downloaded (JSON). Use this only if you need to import data back later.')
    } catch {
      showErr('Could not download restore file')
    } finally {
      setBusy(false)
    }
  }

  const restoreData = async (file: File | null, replace: boolean) => {
    if (!file) return
    if (
      replace &&
      !window.confirm(
        'This will DELETE all your current inventory, shopping list, spending and notifications, then restore from the file. Continue?'
      )
    ) {
      return
    }
    setBusy(true)
    try {
      const text = await file.text()
      const data = JSON.parse(text)
      await api.post('/backup/restore', {
        products: data.products || [],
        shopping_items: data.shopping_items || [],
        purchases: data.purchases || [],
        notifications: data.notifications || [],
        replace_existing: replace,
      })
      showMsg('Data restored. Refresh the page to see changes.')
      window.dispatchEvent(new Event('inventory-reload'))
    } catch {
      showErr('Restore failed. Check the file format.')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteAccount = async () => {
    if (
      !window.confirm(
        'Permanently delete your account and ALL data? This cannot be undone.'
      )
    ) {
      return
    }
    const confirmText = window.prompt('Type DELETE to confirm')
    if (confirmText !== 'DELETE') return
    setBusy(true)
    try {
      await deleteAccount()
    } catch {
      showErr('Could not delete account')
      setBusy(false)
    }
  }

  const nav = [
    { id: 'profile' as const, label: 'Profile', icon: User },
    { id: 'security' as const, label: 'Security', icon: Lock },
    { id: 'appearance' as const, label: 'Appearance', icon: Palette },
    { id: 'notifications' as const, label: 'Notifications', icon: Bell },
    { id: 'data' as const, label: 'Data', icon: Database },
    { id: 'account' as const, label: 'Account', icon: Shield },
  ]

  if (!user) return null

  return (
    <div className="p-5 md:p-8">
      <div className="mb-6">
        <h2 className="text-xl font-bold">Settings</h2>
        <p className="text-sm text-slate-500">Manage your account and preferences</p>
      </div>

      {(message || error) && (
        <div
          className={`mb-4 rounded-xl px-4 py-3 text-sm ${
            message
              ? 'bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300'
              : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'
          }`}
        >
          {message || error}
        </div>
      )}

      <div className="flex flex-col gap-6 lg:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto lg:w-48 lg:flex-col">
          {nav.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setSection(id)}
              className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium whitespace-nowrap ${
                section === id
                  ? 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-400'
                  : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 md:p-6">
          {section === 'profile' && (
            <form onSubmit={saveProfile} className="max-w-md space-y-4">
              <h3 className="font-semibold">Profile Settings</h3>
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-green-100 text-xl font-bold text-green-700">
                  {preview ? (
                    <img src={preview} alt="" className="h-full w-full object-cover" />
                  ) : (
                    (user.name || user.email)[0].toUpperCase()
                  )}
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                  >
                    Change photo
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => onAvatar(e.target.files?.[0] || null)}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">Email</label>
                <input
                  value={user.email}
                  disabled
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60"
              >
                <Save size={16} />
                Save profile
              </button>
            </form>
          )}

          {section === 'security' && (
            <form onSubmit={savePassword} className="max-w-md space-y-4">
              <h3 className="font-semibold">Change password</h3>
              <div>
                <label className="mb-1 block text-sm font-medium">Current password</label>
                <input
                  type="password"
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">New password</label>
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
                  required
                  minLength={8}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">Confirm new password</label>
                <input
                  type="password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60"
              >
                <Lock size={16} />
                Update password
              </button>
            </form>
          )}

          {section === 'appearance' && (
            <div className="max-w-md space-y-4">
              <h3 className="font-semibold">Appearance</h3>
              <p className="text-sm text-slate-500">Choose how the app looks</p>
              <div className="grid gap-2">
                {(['light', 'dark', 'system'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTheme(t)}
                    className={`rounded-xl border px-4 py-3 text-left text-sm font-medium capitalize ${
                      user.theme === t
                        ? 'border-green-500 bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-400'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                    }`}
                  >
                    {t === 'system' ? 'System default' : t + ' mode'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {section === 'notifications' && (
            <div className="max-w-md space-y-4">
              <h3 className="font-semibold">Notification preferences</h3>
              {[
                {
                  key: 'notify_low_stock' as const,
                  label: 'Low stock alerts',
                  desc: 'When items run low or out of stock',
                },
                {
                  key: 'notify_expiry' as const,
                  label: 'Expiry warnings',
                  desc: 'When products are expiring or expired',
                },
                {
                  key: 'notify_shopping' as const,
                  label: 'Shopping list updates',
                  desc: 'Related shopping list notifications',
                },
              ].map(({ key, label, desc }) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 px-4 py-3 dark:border-slate-700"
                >
                  <div>
                    <p className="text-sm font-medium">{label}</p>
                    <p className="text-xs text-slate-500">{desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(user[key])}
                    onChange={(e) => toggleNotify(key, e.target.checked)}
                    className="h-4 w-4 accent-green-600"
                  />
                </label>
              ))}
            </div>
          )}

          {section === 'data' && (
            <div className="max-w-md space-y-6">
              <div>
                <h3 className="font-semibold">Backup & export</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Download a PDF you can open and read on any phone or computer. It lists your
                  inventory, shopping list, spending and notifications.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={exportPdf}
                  className="mt-3 inline-flex items-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60"
                >
                  <Download size={16} />
                  Download PDF backup
                </button>
                <p className="mt-4 text-sm text-slate-500">
                  Need to import data back into the app later? Also save a restore file (technical
                  JSON). Ordinary viewing should use the PDF above.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={exportJsonForRestore}
                  className="mt-2 inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Download size={16} />
                  Download restore file (JSON)
                </button>
              </div>
              <div>
                <h3 className="font-semibold">Restore</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Import a previously exported backup. You can merge or replace existing data.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => restoreRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                  >
                    <Upload size={16} />
                    Merge from file
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const input = document.createElement('input')
                      input.type = 'file'
                      input.accept = 'application/json,.json'
                      input.onchange = () => restoreData(input.files?.[0] || null, true)
                      input.click()
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-red-200 px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                  >
                    <Upload size={16} />
                    Replace all data
                  </button>
                </div>
                <input
                  ref={restoreRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => restoreData(e.target.files?.[0] || null, false)}
                />
              </div>
            </div>
          )}

          {section === 'account' && (
            <div className="max-w-md space-y-6">
              <div>
                <h3 className="font-semibold">Session</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Signed in as {user.email}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Are you sure you want to log out?')) {
                      logout()
                    }
                  }}
                  className="mt-3 inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <LogOut size={16} />
                  Log out
                </button>
              </div>
              <div className="rounded-xl border border-red-200 p-4 dark:border-red-900">
                <h3 className="font-semibold text-red-700 dark:text-red-400">Danger zone</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Permanently delete your account and all associated data. This cannot be
                  undone.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDeleteAccount}
                  className="mt-3 inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                >
                  <Trash2 size={16} />
                  Delete account
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
