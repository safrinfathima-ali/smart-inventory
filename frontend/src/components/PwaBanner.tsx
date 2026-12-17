import { applyUpdate, usePwaState } from '../pwa'

// Small status messages shown at the bottom of the screen on every page:
//  - "You're offline" (never blocks taps)
//  - "New version available" with an Update button
export default function PwaBanner() {
  const { offline, updateReady } = usePwaState()

  if (!offline && !updateReady) return null

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      aria-live="polite"
    >
      {updateReady && (
        <div
          role="status"
          className="pointer-events-auto flex w-full max-w-md items-center justify-between gap-3 rounded-2xl bg-green-600 px-4 py-3 text-sm font-medium text-white shadow-lg"
        >
          <span>A new version of Smart Inventory is ready.</span>
          <button
            type="button"
            onClick={applyUpdate}
            className="shrink-0 rounded-xl bg-white px-3 py-1.5 text-sm font-semibold text-green-700"
          >
            Update
          </button>
        </div>
      )}

      {offline && (
        <div
          role="status"
          className="flex w-full max-w-md items-start gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg ring-1 ring-white/20"
        >
          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
          <span>
            <strong className="font-semibold">You're offline.</strong> Smart Inventory needs an
            internet connection to load and save your data. Changes won't be saved until you're
            back online.
          </span>
        </div>
      )}
    </div>
  )
}
