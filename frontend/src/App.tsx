
import { useMemo, useState } from 'react'
import {
  LayoutDashboard, Package, CalendarClock, ShoppingCart, Bell, Users, Settings,
  Search, Sun, Moon, Plus, TrendingUp, AlertTriangle, PackageCheck, Menu, X,
  Wallet,
} from 'lucide-react'

import Inventory from './pages/Inventory'
import ShoppingList from './pages/ShoppingList'
import Spending from './pages/Spending'

import { useInventory } from './context/InventoryContext'
import type { Product } from './context/InventoryContext'

const navigation = [
  { name: 'Dashboard', icon: LayoutDashboard },
  { name: 'Inventory', icon: Package },
  { name: 'Expiry Tracker', icon: CalendarClock },
  { name: 'Shopping List', icon: ShoppingCart },
  { name: 'Spending', icon: Wallet },
  { name: 'Notifications', icon: Bell },
]

function daysUntil(dateString: string) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const expiry = new Date(`${dateString}T00:00:00`)
  return Math.ceil((expiry.getTime() - today.getTime()) / 86400000)
}

function App() {
  const { products, requestAddProduct, searchQuery, setSearchQuery } = useInventory()

  const [dark, setDark] = useState(false)
  const [activePage, setActivePage] = useState('Dashboard')
  const [mobileMenu, setMobileMenu] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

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

  return (
    <div className={dark ? 'dark' : ''}>
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-white">
        <div className="flex min-h-screen">

          <aside className={`${mobileMenu ? 'flex' : 'hidden'} fixed inset-y-0 left-0 z-50 w-64 flex-col border-r border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 md:flex md:static`}>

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
                className="md:hidden"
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
                onClick={() => alert('Household sharing will be added after account and database setup.')}
                className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Users size={19} />
                Household
              </button>

              <button
                onClick={() => alert('Settings will be added in a later step.')}
                className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Settings size={19} />
                Settings
              </button>
            </div>
          </aside>

          {mobileMenu && (
            <div
              className="fixed inset-0 z-40 bg-black/40 md:hidden"
              onClick={() => setMobileMenu(false)}
            />
          )}

          <main className="min-w-0 flex-1">

            <header className="sticky top-0 z-30 flex min-h-20 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-5 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 md:px-8">

              <div className="flex items-center gap-3">
                <button
                  onClick={() => setMobileMenu(true)}
                  className="md:hidden"
                  aria-label="Open menu"
                >
                  <Menu size={22} />
                </button>

                <div>
                  <h2 className="text-lg font-bold">{activePage}</h2>
                  <p className="text-xs text-slate-500">
                    Welcome to your household workspace
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">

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
                  {expiringProducts.length > 0 && (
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

                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-green-100 font-bold text-green-700">
                  S
                </div>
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

            {/* PAGE ROUTING */}

            {activePage === 'Spending' ? (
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
              <ExpiryPage products={products} />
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
      <table className="w-full min-w-[500px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-xs text-slate-400 dark:border-slate-800">
            {['Product', 'Category', 'Expiry date', 'Status'].map(name => (
              <th key={name} className="pb-3 font-medium">{name}</th>
            ))}
          </tr>
        </thead>

        <tbody>
          {products.map(product => {
            const days = daysUntil(product.expiry)

            const label = days < 0
              ? 'Expired'
              : days === 0
                ? 'Expires today'
                : days === 1
                  ? 'Tomorrow'
                  : `In ${days} days`

            const style = days <= 1
              ? 'bg-red-100 text-red-700'
              : days <= 3
                ? 'bg-amber-100 text-amber-700'
                : 'bg-green-100 text-green-700'

            return (
              <tr
                key={product.id}
                className="border-b border-slate-100 last:border-0 dark:border-slate-800"
              >
                <td className="py-4 font-semibold">{product.name}</td>
                <td className="py-4 text-slate-500">{product.category}</td>
                <td className="py-4 text-slate-500">{product.expiry}</td>
                <td className="py-4">
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${style}`}>
                    {label}
                  </span>
                </td>
              </tr>
            )
          })}

          {products.length === 0 && (
            <tr>
              <td colSpan={4} className="py-10 text-center text-slate-500">
                No products expiring within the next 7 days.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

function ExpiryPage({ products }: { products: Product[] }) {
  const sorted = [...products].sort(
    (a, b) => a.expiry.localeCompare(b.expiry)
  )

  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">
      <div className="mb-6">
        <h2 className="text-2xl font-bold">Expiry Tracker</h2>
        <p className="mt-1 text-sm text-slate-500">
          All your products sorted by expiry date.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <ExpiryTable products={sorted} />
      </div>
    </div>
  )
}

function PlaceholderPage({ page }: { page: string }) {
  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <PackageCheck size={40} className="mx-auto mb-4 text-green-600" />
        <h3 className="text-xl font-bold">{page}</h3>
        <p className="mt-2 text-sm text-slate-500">
          This section is planned for a later development step. Inventory,
          Dashboard and Expiry Tracker are connected and working.
        </p>
      </div>
    </div>
  )
}

export default App
