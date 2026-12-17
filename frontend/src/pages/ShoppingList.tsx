import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Trash2,
  ShoppingCart,
  LoaderCircle,
  Plus,
  Check,
  Pencil,
  X,
  Package,
  Wallet,
} from 'lucide-react'
import api from '../services/api'
import { useInventory } from '../context/InventoryContext'

type ShoppingItem = {
  id: number
  product_id: number | null
  product_name: string
  required_quantity: number
  unit: string
  is_purchased: boolean
  date_added: string
}

const today = () => {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function ShoppingList() {
  const { products } = useInventory()

  const [items, setItems] = useState<ShoppingItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const [showAdd, setShowAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [newQuantity, setNewQuantity] = useState('1')
  const [newUnit, setNewUnit] = useState('Pieces')

  const [editingId, setEditingId] = useState<number | null>(null)
  const [editQuantity, setEditQuantity] = useState('1')

  const [purchaseItem, setPurchaseItem] = useState<ShoppingItem | null>(null)
  const [unitPrice, setUnitPrice] = useState('')
  const [category, setCategory] = useState('Groceries')
  const [expiry, setExpiry] = useState('')
  const [brand, setBrand] = useState('')
  const [purchaseDate, setPurchaseDate] = useState(today())

  const loadShoppingList = async () => {
    try {
      setError('')
      const response = await api.get<ShoppingItem[]>('/shopping/')
      setItems(response.data)
    } catch (err) {
      console.error('Failed to load shopping list:', err)
      setError('Could not load shopping list. Please check the backend.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadShoppingList()
  }, [])

  const addManualItem = async (e: FormEvent) => {
    e.preventDefault()

    if (!newName.trim() || Number(newQuantity) <= 0) {
      alert('Enter a valid product name and quantity.')
      return
    }

    try {
      setSaving(true)

      const response = await api.post<ShoppingItem>('/shopping/manual', {
        product_name: newName.trim(),
        required_quantity: Number(newQuantity),
        unit: newUnit,
      })

      setItems(current => [response.data, ...current])
      setNewName('')
      setNewQuantity('1')
      setNewUnit('Pieces')
      setShowAdd(false)
    } catch (err: any) {
      console.error('Failed to add shopping item:', err)
      alert(
        err.response?.data?.detail ||
        'Could not add this product.'
      )
    } finally {
      setSaving(false)
    }
  }

  const saveQuantity = async (id: number) => {
    if (Number(editQuantity) <= 0) {
      alert('Quantity must be greater than zero.')
      return
    }

    try {
      setSaving(true)

      const response = await api.patch<ShoppingItem>(
        `/shopping/${id}/quantity`,
        { required_quantity: Number(editQuantity) }
      )

      setItems(current =>
        current.map(item => item.id === id ? response.data : item)
      )

      setEditingId(null)
    } catch (err: any) {
      console.error('Failed to update quantity:', err)
      alert(err.response?.data?.detail || 'Could not update quantity.')
    } finally {
      setSaving(false)
    }
  }

  const removeItem = async (id: number) => {
    if (!window.confirm('Remove this product from your shopping list?')) {
      return
    }

    try {
      await api.delete(`/shopping/${id}`)
      setItems(current => current.filter(item => item.id !== id))
    } catch (err) {
      console.error('Failed to remove shopping item:', err)
      alert('Could not remove this item.')
    }
  }

  const openPurchase = (item: ShoppingItem) => {
    const product = products.find(p => p.id === item.product_id) ||
      products.find(p => p.name.toLowerCase() === item.product_name.toLowerCase())

    setPurchaseItem(item)
    setUnitPrice('')
    setCategory(product?.category || 'Groceries')
    setExpiry(product?.expiry || '')
    setBrand(product?.brand || '')
    setPurchaseDate(today())
  }

  const completePurchase = async (e: FormEvent) => {
    e.preventDefault()

    if (!purchaseItem) return

    const existingProduct =
      products.find(p => p.id === purchaseItem.product_id) ||
      products.find(
        p => p.name.toLowerCase() === purchaseItem.product_name.toLowerCase()
      )

    if (!existingProduct && !expiry) {
      alert('Expiry date is required for a new inventory product.')
      return
    }

    if (!existingProduct && !category) {
      alert('Please select a category.')
      return
    }

    if (unitPrice.trim() && (
      !Number.isFinite(Number(unitPrice)) || Number(unitPrice) < 0
    )) {
      alert('Enter a valid purchase cost.')
      return
    }

    try {
      setSaving(true)

      const payload: Record<string, any> = {
        purchase_date: purchaseDate,
      }

      if (unitPrice.trim() !== '') {
        payload.unit_price = Number(unitPrice)
      }

      if (!existingProduct) {
        payload.category = category
        payload.expiry = expiry
        payload.brand = brand || null
      }

      await api.post(
        `/shopping/${purchaseItem.id}/purchase`,
        payload
      )

      setItems(current =>
        current.map(item =>
          item.id === purchaseItem.id
            ? { ...item, is_purchased: true }
            : item
        )
      )

      setPurchaseItem(null)

      // Refresh Inventory data so the purchased stock appears there.
      window.location.reload()
    } catch (err: any) {
      console.error('Failed to complete purchase:', err)
      alert(
        err.response?.data?.detail ||
        'Could not complete this purchase.'
      )
    } finally {
      setSaving(false)
    }
  }

  const getProduct = (item: ShoppingItem) => {
    return products.find(product => product.id === item.product_id) ||
      products.find(
        product => product.name.toLowerCase() === item.product_name.toLowerCase()
      )
  }

  const getStockStatus = (quantity?: number) => {
    if (quantity === undefined) return 'Manual Item'
    if (quantity === 0) return 'Out of Stock'
    if (quantity <= 2) return 'Low Stock'
    return 'In Stock'
  }

  const pendingItems = items.filter(item => !item.is_purchased)
  const purchasedItems = items.filter(item => item.is_purchased)

  const renderItems = (list: ShoppingItem[]) => (
    <div className="overflow-x-auto">
      <table className="rtable w-full min-w-[650px] text-left text-sm">
        <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800">
          <tr>
            <th className="px-5 py-4">Product</th>
            <th className="px-5 py-4">Current Stock</th>
            <th className="px-5 py-4">Required Quantity</th>
            <th className="px-5 py-4">Stock Status</th>
            <th className="px-5 py-4">Actions</th>
          </tr>
        </thead>

        <tbody>
          {list.map(item => {
            const product = getProduct(item)
            const status = getStockStatus(product?.quantity)

            return (
              <tr
                key={item.id}
                className="border-t border-slate-100 dark:border-slate-800"
              >
                <td className="px-5 py-4 font-semibold">
                  {item.product_name}
                  {item.product_id === null && (
                    <span className="ml-2 text-xs text-slate-400">
                      Manual
                    </span>
                  )}
                </td>

                <td data-label="Current stock" className="px-5 py-4">
                  {product
                    ? `${product.quantity} ${product.unit}`
                    : 'Unavailable'}
                </td>

                <td data-label="Required quantity" className="px-5 py-4">
                  {editingId === item.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={editQuantity}
                        onChange={e => setEditQuantity(e.target.value)}
                        className="w-20 rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-800"
                      />
                      <button
                        onClick={() => saveQuantity(item.id)}
                        disabled={saving}
                        className="text-green-600"
                        aria-label="Save quantity"
                      >
                        <Check size={18} />
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="text-slate-500"
                        aria-label="Cancel editing"
                      >
                        <X size={18} />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      {item.required_quantity} {item.unit}
                      {!item.is_purchased && (
                        <button
                          onClick={() => {
                            setEditingId(item.id)
                            setEditQuantity(String(item.required_quantity))
                          }}
                          className="text-blue-600"
                          aria-label="Edit quantity"
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                    </div>
                  )}
                </td>

                <td data-label="Stock status" className="px-5 py-4">
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    status === 'Out of Stock'
                      ? 'bg-red-100 text-red-700'
                      : status === 'Low Stock'
                        ? 'bg-amber-100 text-amber-700'
                        : status === 'In Stock'
                          ? 'bg-green-100 text-green-700'
                          : 'bg-slate-100 text-slate-600'
                  }`}>
                    {status}
                  </span>
                </td>

                <td data-label="Actions" className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    {!item.is_purchased && (
                      <button
                        onClick={() => openPurchase(item)}
                        className="rounded-lg bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-700"
                      >
                        Purchased
                      </button>
                    )}

                    <button
                      onClick={() => removeItem(item.id)}
                      className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                      aria-label={`Remove ${item.product_name}`}
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Shopping List</h2>
          <p className="mt-1 text-sm text-slate-500">
            Pending items are only products with stock less than 2 or that have already expired.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void loadShoppingList()}
            className="flex items-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white hover:bg-green-700"
          >
            Refresh list
          </button>

          <button
            type="button"
            onClick={() => setShowAdd(!showAdd)}
            className="flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold dark:border-slate-700"
          >
            <Plus size={18} />
            Add Product
          </button>
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Total Items</p>
          <p className="mt-2 text-3xl font-bold">{items.length}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Pending</p>
          <p className="mt-2 text-3xl font-bold text-amber-600">
            {pendingItems.length}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Purchased</p>
          <p className="mt-2 text-3xl font-bold text-green-600">
            {purchasedItems.length}
          </p>
        </div>
      </div>

      {showAdd && (
        <form
          onSubmit={addManualItem}
          className="mb-6 rounded-2xl border bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <h3 className="mb-4 font-bold">Add a Shopping Item</h3>

          <div className="grid gap-4 sm:grid-cols-3">
            <input
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="Product name"
              required
              maxLength={200}
              className="rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
            />

            <input
              type="number"
              min="0.01"
              step="any"
              value={newQuantity}
              onChange={e => setNewQuantity(e.target.value)}
              placeholder="Required quantity"
              required
              className="rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
            />

            <select
              value={newUnit}
              onChange={e => setNewUnit(e.target.value)}
              className="rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
            >
              {['Pieces', 'Kg', 'g', 'L', 'ml', 'Pack', 'Bottles'].map(unit => (
                <option key={unit} value={unit}>{unit}</option>
              ))}
            </select>
          </div>

          <div className="mt-4 flex gap-3">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-green-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {saving ? 'Adding...' : 'Add to List'}
            </button>

            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-xl border px-5 py-3 text-sm dark:border-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex justify-center gap-2 p-12 text-slate-500">
          <LoaderCircle size={20} className="animate-spin" />
          Loading shopping list...
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-200 p-8 text-center text-red-600 dark:border-red-900">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => void loadShoppingList()}
            className="mt-4 rounded-lg bg-red-600 px-4 py-2 text-white"
          >
            Try Again
          </button>
        </div>
      ) : (
        <>
          <div className="mb-6 overflow-hidden rounded-2xl border bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 border-b p-5 dark:border-slate-800">
              <ShoppingCart size={20} className="text-green-600" />
              <h3 className="font-bold">Pending Items</h3>
              <span className="ml-auto text-sm text-slate-500">
                {pendingItems.length} items
              </span>
            </div>

            {pendingItems.length === 0 ? (
              <div className="p-10 text-center text-slate-500">
                <ShoppingCart size={35} className="mx-auto mb-3 text-slate-300" />
                <p className="font-semibold">No pending items.</p>
                <p className="mt-1 text-sm text-slate-500">Items appear here automatically when stock is less than 2 or a product has expired.</p>
                <p className="mt-1 text-sm">
                  Low-stock products will appear here automatically.
                </p>
              </div>
            ) : renderItems(pendingItems)}
          </div>

          <div className="overflow-hidden rounded-2xl border bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 border-b p-5 dark:border-slate-800">
              <Check size={20} className="text-green-600" />
              <h3 className="font-bold">Purchased Items</h3>
              <span className="ml-auto text-sm text-slate-500">
                {purchasedItems.length} items
              </span>
            </div>

            {purchasedItems.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                Your purchased items will appear here.
              </p>
            ) : renderItems(purchasedItems)}
          </div>
        </>
      )}

      {purchaseItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
          <form
            onSubmit={completePurchase}
            className="my-auto w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900"
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h3 className="text-xl font-bold">Complete Purchase</h3>
                <p className="mt-1 text-sm text-slate-500">
                  {purchaseItem.product_name}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setPurchaseItem(null)}
                className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={20} />
              </button>
            </div>

            <div className="mb-4 rounded-xl bg-green-50 p-4 text-sm text-green-800 dark:bg-green-950 dark:text-green-200">
              <Package size={18} className="mb-2" />
              {purchaseItem.required_quantity} {purchaseItem.unit} will be added to Inventory.
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium">
                  Purchase cost per unit (₹) — optional
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={unitPrice}
                  onChange={e => setUnitPrice(e.target.value)}
                  placeholder="Leave blank to skip Spending"
                  className="w-full rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  Purchase date
                </label>
                <input
                  type="date"
                  max={today()}
                  required
                  value={purchaseDate}
                  onChange={e => setPurchaseDate(e.target.value)}
                  className="w-full rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              {!getProduct(purchaseItem) && (
                <>
                  <p className="text-sm font-semibold text-slate-600">
                    New Inventory Product Details
                  </p>

                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      Category
                    </label>
                    <select
                      value={category}
                      onChange={e => setCategory(e.target.value)}
                      required
                      className="w-full rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
                    >
                      {['Groceries', 'Dairy', 'Bakery', 'Beverages', 'Vegetables'].map(value => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      Expiry Date
                    </label>
                    <input
                      type="date"
                      value={expiry}
                      onChange={e => setExpiry(e.target.value)}
                      required
                      className="w-full rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      Brand (optional)
                    </label>
                    <input
                      value={brand}
                      onChange={e => setBrand(e.target.value)}
                      className="w-full rounded-xl border p-3 dark:border-slate-700 dark:bg-slate-800"
                      placeholder="Brand name"
                    />
                  </div>
                </>
              )}

              <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <Wallet size={17} className="mb-1" />
                {unitPrice.trim()
                  ? `₹${(Number(unitPrice || 0) * purchaseItem.required_quantity).toFixed(2)} will be recorded in Spending.`
                  : 'No Spending record will be created.'}
              </div>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-green-600 px-4 py-3 font-semibold text-white disabled:opacity-50"
              >
                {saving ? 'Processing...' : 'Confirm Purchase'}
              </button>

              <button
                type="button"
                onClick={() => setPurchaseItem(null)}
                className="rounded-xl border px-4 py-3 dark:border-slate-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

export default ShoppingList