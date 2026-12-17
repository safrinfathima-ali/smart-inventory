import { useState } from 'react'
import { Users, Copy, Check, UserPlus, Shield } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

export default function Household() {
  const { user } = useAuth()
  const [copied, setCopied] = useState(false)

  if (!user) return null

  const inviteText = `Join our household on Smart Inventory. Create your own account at the app login page with your email, then we can share the same home inventory workflow. Your data stays private to your login until full household sharing is enabled.`

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // ignore
    }
  }

  return (
    <div className="p-5 md:p-8">
      <div className="mb-6">
        <h2 className="text-xl font-bold">Household</h2>
        <p className="text-sm text-slate-500">
          Your account and how household access works today
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 md:p-6">
          <div className="mb-4 flex items-center gap-2">
            <Shield size={20} className="text-green-600" />
            <h3 className="font-semibold">Your account</h3>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-green-100 text-lg font-bold text-green-700">
              {user.profile_picture ? (
                <img src={user.profile_picture} alt="" className="h-full w-full object-cover" />
              ) : (
                (user.name || user.email)[0].toUpperCase()
              )}
            </div>
            <div>
              <p className="font-semibold">{user.name || 'Member'}</p>
              <p className="text-sm text-slate-500">{user.email}</p>
              <p className="mt-1 text-xs text-slate-400">Owner of this private workspace</p>
            </div>
          </div>
          <ul className="mt-5 space-y-2 text-sm text-slate-600 dark:text-slate-300">
            <li>Inventory, shopping list, spending and notifications are stored only for your login.</li>
            <li>Other people cannot see your data unless they use your account.</li>
            <li>You can export a backup anytime from Settings → Data.</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 md:p-6">
          <div className="mb-4 flex items-center gap-2">
            <UserPlus size={20} className="text-green-600" />
            <h3 className="font-semibold">Invite family</h3>
          </div>
          <p className="text-sm text-slate-500">
            Shared household workspaces (one inventory for everyone) are the next step. For now each
            person can create their own secure account. Copy a short note to send them:
          </p>
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-700 dark:bg-slate-800">
            {inviteText}
          </div>
          <button
            type="button"
            onClick={copyInvite}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            {copied ? <Check size={16} className="text-green-600" /> : <Copy size={16} />}
            {copied ? 'Copied' : 'Copy invite text'}
          </button>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 md:p-6 lg:col-span-2">
          <div className="mb-4 flex items-center gap-2">
            <Users size={20} className="text-green-600" />
            <h3 className="font-semibold">Coming next: shared household</h3>
          </div>
          <p className="text-sm text-slate-500">
            Planned features: invite members by email, shared inventory and shopping list, role-based
            permissions (owner / member), and a single spending view for the home. Account login and
            per-user database isolation are already in place so this can be added without rewriting the
            workspace.
          </p>
        </section>
      </div>
    </div>
  )
}
