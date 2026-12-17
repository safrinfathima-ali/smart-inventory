import { useState } from 'react'
import type { FormEvent } from 'react'
import { PackageCheck } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { API_BASE } from '../services/api'

type Mode = 'login' | 'register' | 'forgot'

export default function Auth() {
  const { login, register } = useAuth()
  const [mode, setMode] = useState<Mode>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setBusy(true)
    try {
      if (mode === 'login') {
        await login(email.trim(), password)
      } else if (mode === 'register') {
        if (name.trim().length < 1) {
          setError('Please enter your name.')
          return
        }
        if (password.length < 8) {
          setError('Password must be at least 8 characters.')
          return
        }
        await register(name.trim(), email.trim(), password)
      } else {
        // forgot – call backend
        const res = await fetch(`${API_BASE}/auth/forgot-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim() }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          setError(
            typeof data.detail === 'string'
              ? data.detail
              : 'Password reset is not available right now.'
          )
          return
        }
        setInfo(data.message || 'Check your email for reset instructions.')
      }
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Something went wrong. Please try again.'
      setError(typeof msg === 'string' ? msg : 'Request failed.')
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
            {mode === 'login' && 'Sign in to your household workspace'}
            {mode === 'register' && 'Create your account'}
            {mode === 'forgot' && 'Reset your password'}
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label className="mb-1 block text-sm font-medium">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
                required
                autoComplete="name"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
              required
              autoComplete="email"
            />
          </div>

          {mode !== 'forgot' && (
            <div>
              <label className="mb-1 block text-sm font-medium">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
                required
                minLength={mode === 'register' ? 8 : 1}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
              {error}
            </p>
          )}
          {info && (
            <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
              {info}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-green-600 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60"
          >
            {busy
              ? 'Please wait…'
              : mode === 'login'
                ? 'Sign in'
                : mode === 'register'
                  ? 'Create account'
                  : 'Send reset link'}
          </button>
        </form>

        <div className="mt-6 space-y-2 text-center text-sm text-slate-500">
          {mode === 'login' && (
            <>
              <button
                type="button"
                className="text-green-600 hover:underline"
                onClick={() => {
                  setMode('forgot')
                  setError('')
                  setInfo('')
                }}
              >
                Forgot password?
              </button>
              <p>
                No account?{' '}
                <button
                  type="button"
                  className="font-medium text-green-600 hover:underline"
                  onClick={() => {
                    setMode('register')
                    setError('')
                  }}
                >
                  Register
                </button>
              </p>
            </>
          )}
          {mode === 'register' && (
            <p>
              Already have an account?{' '}
              <button
                type="button"
                className="font-medium text-green-600 hover:underline"
                onClick={() => {
                  setMode('login')
                  setError('')
                }}
              >
                Sign in
              </button>
            </p>
          )}
          {mode === 'forgot' && (
            <button
              type="button"
              className="font-medium text-green-600 hover:underline"
              onClick={() => {
                setMode('login')
                setError('')
                setInfo('')
              }}
            >
              Back to sign in
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
