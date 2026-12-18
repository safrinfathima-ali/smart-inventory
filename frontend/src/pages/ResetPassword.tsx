import { useState } from 'react'
import type { FormEvent } from 'react'
import { PackageCheck } from 'lucide-react'
import { API_BASE } from '../services/api'

type Props = {
  /** The one-time token from the e-mailed link. Kept only in memory. */
  token: string
  /** Called when the person leaves this page (back to sign in / the app). */
  onFinished: () => void
}

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800'

export default function ResetPassword({ token, onFinished }: Props) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [linkProblem, setLinkProblem] = useState(false)
  const [done, setDone] = useState(false)

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setError('The two passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`${API_BASE}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, new_password: password }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setDone(true)
        return
      }
      if (res.status === 400) setLinkProblem(true)
      if (typeof data.detail === 'string') {
        setError(data.detail)
      } else if (res.status === 422) {
        setError('Please choose a password of 8 to 72 characters.')
      } else {
        setError('Something went wrong. Please try again.')
      }
    } catch {
      setError('Could not reach the server. Check your internet connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-green-600 text-white">
            <PackageCheck size={26} />
          </div>
          <h1 className="text-xl font-bold">Smart Inventory</h1>
          <p className="mt-1 text-sm text-slate-500">
            {done ? 'Password changed' : 'Choose a new password'}
          </p>
        </div>

        {done ? (
          <div className="space-y-4">
            <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
              Your password has been changed. You can now sign in with it.
            </p>
            <button
              type="button"
              onClick={onFinished}
              className="w-full rounded-xl bg-green-600 py-2.5 text-sm font-semibold text-white hover:bg-green-700"
            >
              Go to sign in
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-sm font-medium">New password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">Confirm new password</label>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className={inputClass}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </div>

            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-green-600 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60"
            >
              {busy ? 'Please wait…' : 'Change password'}
            </button>

            <div className="text-center text-sm text-slate-500">
              <button type="button" className="text-green-600 hover:underline" onClick={onFinished}>
                {linkProblem ? 'Back to sign in to request a new link' : 'Back to sign in'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
