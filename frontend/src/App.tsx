import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Package, CalendarClock, ShoppingCart, Bell, Settings,
  Search, Sun, Moon, Plus, TrendingUp, AlertTriangle, PackageCheck, Menu, X,
  Wallet, CheckCircle2, Trash2,
} from 'lucide-react'

import Inventory from './pages/Inventory'
import ShoppingList from './pages/ShoppingList'
import Spending from './pages/Spending'
import Notifications from './pages/Notifications'
import SettingsPage from './pages/Settings'
import Auth from './pages/Auth'
import ResetPassword from './pages/ResetPassword'

import { useInventory } from './context/InventoryContext'
import type { Product } from './context/InventoryContext'
import { useAuth } from './context/AuthContext'
import api from './services/api'

const navigation = [
  { name: 'Dashboard', icon: LayoutDashboard },
  { name: 'Inventory', icon: Package },
  { name: 'Expiry Tracker', icon: CalendarClock },
  { name: 'Shopping List', icon: ShoppingCart },
  { name: 'Spending', icon: Wallet },
  { name: 'Notifications', icon: Bell },
]

// Each page has its own web address, so Refresh and the Back button stay on the same page.
const pagePaths: Record<string, string> = {
  Dashboard: '/',
  Inventory: '/inventory',
  'Expiry Tracker': '/expiry',
  'Shopping List': '/shopping-list',
  Spending: '/spending',
  Notifications: '/notifications',
  Settings: '/settings',
}

// The password-reset e-mail links to  <site>/#reset-token=...  The token sits after the '#',
// so it is never sent to any server. It is read once when the page loads, then removed
// from the address bar so it does not stay in the browser history.
function takeResetTokenFromAddress(): string | null {
  const match = window.location.hash.match(/^#reset-token=([A-Za-z0-9._-]+)$/)
  if (!match) return null
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
  return match[1]
}
const initialResetToken = takeResetTokenFromAddress()

function pageForPath(pathname: string) {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return Object.keys(pagePaths).find(name => pagePaths[name] === clean)
}

function daysUntil(dateString: string) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const expiry = new Date(`${dateString}T00:00:00`)
  return Math.ceil((expiry.getTime() - today.getTime()) / 86400000)
}

type ExpiryStatus = 'expired' | 'soon' | 'safe'

function getExpiryStatus(product: Product): ExpiryStatus {
  const days = daysUntil(product.expiry)

  if (days < 0) return 'expired'
  if (days <= 7) return 'soon'
  return 'safe'
}

function getRemainingDaysLabel(days: number) {
  if (days < 0) {
    const overdue = Math.abs(days)
    return `Expired ${overdue} ${overdue === 1 ? 'day' : 'days'} ago`
  }

  if (days === 0) return 'Expires today'
  if (days === 1) return '1 day left'

  return `${days} days left`
}

function App() {
  const {
    products,
    requestAddProduct,
    searchQuery,
    setSearchQuery,
    updateQuantity,
  } = useInventory()

  const { user, loading: authLoading } = useAuth()

  const [dark, setDark] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const [resetToken, setResetToken] = useState<string | null>(initialResetToken)
  const currentPage = pageForPath(location.pathname)
  const activePage = currentPage ?? 'Dashboard'
  const setActivePage = (page: string) => navigate(pagePaths[page] ?? '/')
  const [mobileMenu, setMobileMenu] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)

  // Unknown web address -> go to the Dashboard
  useEffect(() => {
    if (!currentPage) navigate('/', { replace: true })
  }, [currentPage, navigate])

  // New page: start at the top and show the page name in the browser/app title
  useEffect(() => {
    window.scrollTo(0, 0)
    document.title =
      activePage === 'Dashboard' ? 'Smart Inventory' : `${activePage} · Smart Inventory`
  }, [activePage])

  // Colour of the phone's status bar follows light/dark mode
  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', dark ? '#0f172a' : '#ffffff')
  }, [dark])

  // Apply theme from user settings or local toggle
  useEffect(() => {
    if (!user) return
    if (user.theme === 'dark') setDark(true)
    else if (user.theme === 'light') setDark(false)
    else {
      setDark(window.matchMedia('(prefers-color-scheme: dark)').matches)
    }
  }, [user?.theme])

  useEffect(() => {
    if (!user) return

    const loadUnreadCount = async () => {
      try {
        const response = await api.get('/notifications/unread-count')
        setUnreadCount(response.data.unread_count)
      } catch (error) {
        console.error('Failed to load unread notifications:', error)
      }
    }

    const handleNotificationUpdate = () => {
      loadUnreadCount()
    }

    loadUnreadCount()

    window.addEventListener('notifications-updated', handleNotificationUpdate)

    return () => {
      window.removeEventListener(
        'notifications-updated',
        handleNotificationUpdate
      )
    }
  }, [user])

  const expiringProducts = useMemo(() => products
    .filter(product => daysUntil(product.expiry) <= 7)
    .sort((a, b) => a.expiry.localeCompare(b.expiry)), [products])

  const lowStock = products.filter(
    product => product.quantity > 0 && product.quantity <= 2
  ).length

  const outOfStock = products.filter(
    product => product.quantity === 0
  ).length

  const totalUnits = products.reduce(
    (sum, product) => sum + product.quantity, 0
  )

  const inventoryValue = products.reduce(
    (sum, product) => sum + product.quantity * product.price, 0
  )

  const addFromDashboard = () => {
    setActivePage('Inventory')
    requestAddProduct()
  }

  if (resetToken) {
    return <ResetPassword token={resetToken} onFinished={() => setResetToken(null)} />
  }

  if (authLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 dark:bg-slate-950">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    )
  }

  if (!user) {
    return <Auth />
  }

  return (
    <div className={dark ? 'dark' : ''}>
      <div className="min-h-dvh bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-white">
        <div className="flex min-h-dvh">

          <aside className={`${mobileMenu ? 'flex' : 'hidden'} fixed inset-y-0 left-0 z-50 w-64 max-w-[85vw] flex-col overflow-y-auto border-r border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:flex lg:static`}>

            <div className="mb-10 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-600 text-white">
                  <PackageCheck size={23} />
                </div>
                <div>
                  <h1 className="font-bold">Smart Inventory</h1>
                  <p className="text-xs text-slate-500">Household manager</p>
                </div>
              </div>

              <button
                onClick={() => setMobileMenu(false)}
                className="p-1 lg:hidden"
                aria-label="Close menu"
              >
                <X size={20} />
              </button>
            </div>

            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Workspace
            </p>

            <nav className="flex-1 space-y-2">
              {navigation.map(({ name, icon: Icon }) => (
                <button
                  key={name}
                  onClick={() => {
                    setActivePage(name)
                    setMobileMenu(false)
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition ${
                    activePage === name
                      ? 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-400'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon size={19} />
                  {name}
                </button>
              ))}
            </nav>

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">

              <button
                onClick={() => {
                  setActivePage('Settings')
                  setMobileMenu(false)
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm ${
                  activePage === 'Settings'
                    ? 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-400'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Settings size={19} />
                Settings
              </button>
            </div>
          </aside>

          {mobileMenu && (
            <div
              className="fixed inset-0 z-40 bg-black/40 lg:hidden"
              onClick={() => setMobileMenu(false)}
            />
          )}

          <main className="min-w-0 flex-1">

            <header className="sticky top-0 z-30 flex min-h-20 items-center justify-between gap-2 border-b border-slate-200 bg-white/90 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur sm:gap-3 sm:px-5 dark:border-slate-800 dark:bg-slate-900/90 md:px-8">

              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <button
                  onClick={() => setMobileMenu(true)}
                  className="-ml-1 shrink-0 p-2 lg:hidden"
                  aria-label="Open menu"
                >
                  <Menu size={22} />
                </button>

                <div className="min-w-0">
                  <h2 className="truncate text-lg font-bold">{activePage}</h2>
                  <p className="hidden text-xs text-slate-500 sm:block">
                    Welcome to your household workspace
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">

                <button
                  onClick={() => {
                    setSearchOpen(value => !value)
                    setActivePage('Inventory')
                  }}
                  className="rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                  aria-label="Search inventory"
                >
                  <Search size={19} />
                </button>

                <button
                  onClick={() => setActivePage('Notifications')}
                  className="relative rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                  aria-label="Notifications"
                >
                  <Bell size={19} />
                  {unreadCount > 0 && (
                    <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-red-500" />
                  )}
                </button>

                <button
                  onClick={() => setDark(value => !value)}
                  className="rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                  aria-label="Toggle colour theme"
                >
                  {dark ? <Sun size={19} /> : <Moon size={19} />}
                </button>

                <button
                  type="button"
                  onClick={() => setActivePage('Settings')}
                  className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-green-100 font-bold text-green-700"
                  title={user.name || user.email}
                >
                  {user.profile_picture ? (
                    <img src={user.profile_picture} alt="" className="h-full w-full object-cover" />
                  ) : (
                    (user.name || user.email || 'U')[0].toUpperCase()
                  )}
                </button>
              </div>
            </header>

            {searchOpen && (
              <div className="border-b border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <input
                  autoFocus
                  value={searchQuery}
                  onChange={event => setSearchQuery(event.target.value)}
                  placeholder="Search inventory by product name..."
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <p className="mt-2 text-xs text-slate-500">
                  Search results appear on the Inventory page.
                </p>
              </div>
            )}

            {activePage === 'Settings' ? (
              <SettingsPage />
            ) : activePage === 'Notifications' ? (
              <Notifications />
            ) : activePage === 'Spending' ? (
              <Spending />
            ) : activePage === 'Inventory' ? (
              <Inventory />
            ) : activePage === 'Shopping List' ? (
              <ShoppingList />
            ) : activePage === 'Dashboard' ? (

              <div className="mx-auto max-w-7xl p-5 md:p-8">

                <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-bold">Greeting 👋</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      Here's what's happening with your household inventory.
                    </p>
                  </div>

                  <button
                    onClick={addFromDashboard}
                    className="flex items-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-green-700"
                  >
                    <Plus size={18} />
                    Add product
                  </button>
                </div>

                <div className="mb-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
                  <DashboardStat
                    title="Total Products"
                    value={products.length.toString()}
                    note="Items in inventory"
                    icon={Package}
                    color="bg-green-100 text-green-700"
                  />

                  <DashboardStat
                    title="Expiring Soon"
                    value={expiringProducts.length.toString().padStart(2, '0')}
                    note="Within 7 days"
                    icon={CalendarClock}
                    color="bg-amber-100 text-amber-700"
                  />

                  <DashboardStat
                    title="Low Stock"
                    value={lowStock.toString().padStart(2, '0')}
                    note="2 units or fewer"
                    icon={AlertTriangle}
                    color="bg-red-100 text-red-700"
                  />

                  <DashboardStat
                    title="Inventory Value"
                    value={`₹${Math.round(inventoryValue).toLocaleString('en-IN')}`}
                    note="Current quantity × price"
                    icon={TrendingUp}
                    color="bg-blue-100 text-blue-700"
                  />
                </div>

                <div className="grid gap-6 xl:grid-cols-3">

                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 xl:col-span-2">
                    <div className="mb-6 flex items-center justify-between">
                      <div>
                        <h3 className="font-bold">Inventory Overview</h3>
                        <p className="mt-1 text-xs text-slate-500">
                          Based on your saved product quantities
                        </p>
                      </div>
                      <Package size={21} className="text-green-600" />
                    </div>

                    <div className="space-y-5">
                      <OverviewRow
                        name="In Stock"
                        count={products.filter(product => product.quantity > 0).length}
                        total={products.length}
                        color="bg-green-500"
                      />

                      <OverviewRow
                        name="Running Low (2 units or fewer)"
                        count={lowStock}
                        total={products.length}
                        color="bg-amber-400"
                      />

                      <OverviewRow
                        name="Out of Stock"
                        count={outOfStock}
                        total={products.length}
                        color="bg-red-400"
                      />
                    </div>

                    <p className="mt-5 text-xs text-slate-500">
                      Total units currently recorded: {totalUnits}
                    </p>
                  </section>

                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="mb-5 flex items-center justify-between">
                      <div>
                        <h3 className="font-bold">Quick Summary</h3>
                        <p className="mt-1 text-xs text-slate-500">
                          Current inventory status
                        </p>
                      </div>
                      <TrendingUp size={21} className="text-green-600" />
                    </div>

                    <div className="space-y-4">
                      <div className="rounded-xl bg-green-50 p-4 dark:bg-green-950/40">
                        <p className="text-xs text-green-700 dark:text-green-400">
                          Product categories
                        </p>
                        <p className="mt-1 text-2xl font-bold text-green-700 dark:text-green-400">
                          {new Set(products.map(product => product.category)).size}
                        </p>
                      </div>

                      <div className="rounded-xl bg-blue-50 p-4 dark:bg-blue-950/40">
                        <p className="text-xs text-blue-700 dark:text-blue-400">
                          Products with quantity
                        </p>
                        <p className="mt-1 text-2xl font-bold text-blue-700 dark:text-blue-400">
                          {products.filter(product => product.quantity > 0).length}
                        </p>
                      </div>
                    </div>
                  </section>

                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 xl:col-span-3">
                    <div className="mb-5 flex items-center justify-between">
                      <div>
                        <h3 className="font-bold">Upcoming Expiry</h3>
                        <p className="mt-1 text-xs text-slate-500">
                          Products expiring within 7 days or already expired
                        </p>
                      </div>

                      <button
                        onClick={() => setActivePage('Expiry Tracker')}
                        className="text-sm font-semibold text-green-700 dark:text-green-400"
                      >
                        View all
                      </button>
                    </div>

                    <ExpiryTable products={expiringProducts.slice(0, 5)} />
                  </section>
                </div>

                <footer className="mt-8 text-center text-xs text-slate-400">
                  Smart Inventory · Data saved in this browser
                </footer>
              </div>

            ) : activePage === 'Expiry Tracker' ? (
              <ExpiryPage
                products={products}
                onUpdateQuantity={updateQuantity}
              />
            ) : (
              <PlaceholderPage page={activePage} />
            )}

          </main>
        </div>
      </div>
    </div>
  )
}

function DashboardStat({
  title,
  value,
  note,
  icon: Icon,
  color,
}: {
  title: string
  value: string
  note: string
  icon: typeof Package
  color: string
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm font-medium text-slate-500">{title}</p>
        <div className={`rounded-xl p-2.5 ${color}`}>
          <Icon size={20} />
        </div>
      </div>
      <h3 className="text-3xl font-bold">{value}</h3>
      <p className="mt-2 text-xs text-slate-500">{note}</p>
    </div>
  )
}

function OverviewRow({
  name,
  count,
  total,
  color,
}: {
  name: string
  count: number
  total: number
  color: string
}) {
  const percent = total ? Math.round(count / total * 100) : 0

  return (
    <div>
      <div className="mb-2 flex justify-between gap-3 text-sm">
        <span className="font-medium">{name}</span>
        <span className="text-slate-500">
          {count} products · {percent}%
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className={`h-full rounded-full ${color}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  )
}

function ExpiryTable({ products }: { products: Product[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="rtable w-full min-w-[650px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-xs text-slate-400 dark:border-slate-800">
            {['Product', 'Category', 'Quantity', 'Expiry date', 'Status'].map(name => (
              <th key={name} className="pb-3 font-medium">{name}</th>
            ))}
          </tr>
        </thead>

        <tbody>
          {products.map(product => {
            const days = daysUntil(product.expiry)
            const status = getExpiryStatus(product)

            const style = status === 'expired'
              ? 'bg-red-100 text-red-700'
              : status === 'soon'
                ? 'bg-amber-100 text-amber-700'
                : 'bg-green-100 text-green-700'

            return (
              <tr
                key={product.id}
                className="border-b border-slate-100 last:border-0 dark:border-slate-800"
              >
                <td className="py-4 font-semibold">{product.name}</td>
                <td data-label="Category" className="py-4 text-slate-500">{product.category}</td>
                <td data-label="Quantity" className="py-4 text-slate-500">
                  {product.quantity} {product.unit}
                </td>
                <td data-label="Expiry date" className="py-4 text-slate-500">{product.expiry}</td>
                <td data-label="Status" className="py-4">
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${style}`}>
                    {getRemainingDaysLabel(days)}
                  </span>
                </td>
              </tr>
            )
          })}

          {products.length === 0 && (
            <tr>
              <td colSpan={5} className="py-10 text-center text-slate-500">
                No products expiring within the next 7 days.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

type ExpiryFilter = 'all' | 'expired' | 'soon' | 'safe'

function ExpiryPage({
  products,
  onUpdateQuantity,
}: {
  products: Product[]
  onUpdateQuantity: (id: number, amount: number) => Promise<boolean>
}) {
  const [filter, setFilter] = useState<ExpiryFilter>('all')
  const [actionProductId, setActionProductId] = useState<number | null>(null)
  const [actionType, setActionType] = useState<'consumed' | 'discarded' | null>(null)
  const [actionQuantity, setActionQuantity] = useState('')
  const [actionError, setActionError] = useState('')
  const [saving, setSaving] = useState(false)

  const expiredProducts = products.filter(
    product => getExpiryStatus(product) === 'expired'
  )

  const soonProducts = products.filter(
    product => getExpiryStatus(product) === 'soon'
  )

  const safeProducts = products.filter(
    product => getExpiryStatus(product) === 'safe'
  )

  const atRiskValue = products
    .filter(product =>
      product.quantity > 0 && getExpiryStatus(product) !== 'safe'
    )
    .reduce(
      (sum, product) => sum + product.quantity * product.price,
      0
    )

  const sortedProducts = useMemo(() => {
    return [...products]
      .filter(product => {
        if (filter === 'all') return true
        return getExpiryStatus(product) === filter
      })
      .sort((a, b) => a.expiry.localeCompare(b.expiry))
  }, [products, filter])

  const openAction = (
    product: Product,
    type: 'consumed' | 'discarded'
  ) => {
    setActionProductId(product.id)
    setActionType(type)
    setActionQuantity('')
    setActionError('')
  }

  const closeAction = () => {
    setActionProductId(null)
    setActionType(null)
    setActionQuantity('')
    setActionError('')
  }

  const handleActionSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
    product: Product
  ) => {
    event.preventDefault()

    const amount = Number(actionQuantity)

    if (!Number.isFinite(amount) || amount <= 0) {
      setActionError('Enter a quantity greater than zero.')
      return
    }

    if (amount > product.quantity) {
      setActionError(`You only have ${product.quantity} ${product.unit} available.`)
      return
    }

    setSaving(true)
    setActionError('')

    try {
      const success = await onUpdateQuantity(product.id, -amount)

      if (success) {
        closeAction()
      }
    } catch {
      setActionError('Could not update stock. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const filters: { value: ExpiryFilter; label: string; count: number }[] = [
    { value: 'all', label: 'All products', count: products.length },
    { value: 'expired', label: 'Expired', count: expiredProducts.length },
    { value: 'soon', label: 'Expiring soon', count: soonProducts.length },
    { value: 'safe', label: 'Safe', count: safeProducts.length },
  ]

  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">

      <div className="mb-6">
        <h2 className="text-2xl font-bold">Expiry Tracker</h2>
        <p className="mt-1 text-sm text-slate-500">
          Monitor expiry dates, remaining stock, and products that need attention.
        </p>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Expired products</p>
          <p className="mt-2 text-3xl font-bold text-red-600">
            {expiredProducts.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">Past expiry date</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Expiring soon</p>
          <p className="mt-2 text-3xl font-bold text-amber-600">
            {soonProducts.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">Within the next 7 days</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Safe products</p>
          <p className="mt-2 text-3xl font-bold text-green-600">
            {safeProducts.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">More than 7 days remaining</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">At-risk stock value</p>
          <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            ₹{Math.round(atRiskValue).toLocaleString('en-IN')}
          </p>
          <p className="mt-1 text-xs text-slate-500">Expired + expiring soon stock</p>
        </div>

      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {filters.map(item => (
          <button
            key={item.value}
            onClick={() => setFilter(item.value)}
            className={`rounded-xl px-4 py-2.5 text-sm font-medium transition ${
              filter === item.value
                ? 'bg-green-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
            <span className="ml-2 opacity-75">({item.count})</span>
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold">Products by expiry date</h3>
            <p className="mt-1 text-xs text-slate-500">
              Sorted by nearest expiry first
            </p>
          </div>

          <span className="text-sm text-slate-500">
            {sortedProducts.length} products
          </span>
        </div>

        <div className="space-y-4">

          {sortedProducts.map(product => {
            const days = daysUntil(product.expiry)
            const status = getExpiryStatus(product)

            const statusStyle = status === 'expired'
              ? 'bg-red-100 text-red-700'
              : status === 'soon'
                ? 'bg-amber-100 text-amber-700'
                : 'bg-green-100 text-green-700'

            const isActionOpen = actionProductId === product.id

            return (
              <div
                key={product.id}
                className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"
              >

                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-semibold">{product.name}</h4>
                      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusStyle}`}>
                        {status === 'expired'
                          ? 'Expired'
                          : status === 'soon'
                            ? 'Expiring soon'
                            : 'Safe'}
                      </span>
                    </div>

                    <p className="mt-1 text-sm text-slate-500">
                      {product.category} · Expires: {product.expiry}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                      <span>
                        <span className="text-slate-500">Stock: </span>
                        <strong>{product.quantity} {product.unit}</strong>
                      </span>

                      <span>
                        <span className="text-slate-500">Expiry: </span>
                        <strong>{getRemainingDaysLabel(days)}</strong>
                      </span>

                      <span>
                        <span className="text-slate-500">Stock value: </span>
                        <strong>
                          ₹{(product.quantity * product.price).toLocaleString('en-IN')}
                        </strong>
                      </span>
                    </div>
                  </div>

                  {product.quantity > 0 && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => openAction(product, 'consumed')}
                        className="flex items-center gap-2 rounded-lg border border-green-200 px-3 py-2 text-sm font-medium text-green-700 hover:bg-green-50 dark:border-green-900 dark:text-green-400 dark:hover:bg-green-950/40"
                      >
                        <CheckCircle2 size={16} />
                        Consumed
                      </button>

                      <button
                        onClick={() => openAction(product, 'discarded')}
                        className="flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
                      >
                        <Trash2 size={16} />
                        Discarded
                      </button>
                    </div>
                  )}

                </div>

                {isActionOpen && actionType && (
                  <form
                    onSubmit={event => handleActionSubmit(event, product)}
                    className="mt-4 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/70"
                  >
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h5 className="font-semibold">
                        {actionType === 'consumed'
                          ? 'Record consumed quantity'
                          : 'Record discarded quantity'}
                      </h5>

                      <button
                        type="button"
                        onClick={closeAction}
                        className="rounded-lg p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                        aria-label="Close quantity form"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <p className="mb-3 text-sm text-slate-500">
                      Available: {product.quantity} {product.unit}
                    </p>

                    <label className="mb-2 block text-sm font-medium">
                      Quantity to {actionType === 'consumed' ? 'consume' : 'discard'}
                    </label>

                    <div className="flex flex-wrap gap-2">
                      <input
                        type="number"
                        min="0"
                        max={product.quantity}
                        step="any"
                        value={actionQuantity}
                        onChange={event => {
                          setActionQuantity(event.target.value)
                          setActionError('')
                        }}
                        placeholder={`Enter quantity in ${product.unit}`}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-900"
                        required
                      />

                      <button
                        type="submit"
                        disabled={saving}
                        className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {saving ? 'Saving...' : 'Update stock'}
                      </button>
                    </div>

                    {actionError && (
                      <p className="mt-2 text-sm text-red-600">
                        {actionError}
                      </p>
                    )}
                  </form>
                )}

              </div>
            )
          })}

          {sortedProducts.length === 0 && (
            <div className="py-10 text-center text-slate-500">
              No products match this filter.
            </div>
          )}

        </div>

      </div>

    </div>
  )
}

function PlaceholderPage({ page }: { page: string }) {
  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-xl font-bold">{page}</h2>
        <p className="mt-2 text-sm text-slate-500">
          This section is not available yet.
        </p>
      </div>
    </div>
  )
}

export default App