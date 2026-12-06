
import { useEffect, useState } from 'react'
import { Trash2, ShoppingCart, LoaderCircle } from 'lucide-react'
import api from '../services/api'
import { useInventory } from '../context/InventoryContext'

type ShoppingItem = {
  id: number
  product_id: number | null
  product_name: string
  date_added: string
}

function ShoppingList() {
  const { products } = useInventory()

  const [items, setItems] = useState<ShoppingItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadShoppingList = async () => {
    try {
      setError('')
      const response = await api.get<ShoppingItem[]>(
  'http://127.0.0.1:8000/shopping/'
)
      setItems(response.data)
    } catch (err) {
      console.error('Failed to load shopping list:', err)
      setError('Could not load shopping list. Please check the backend.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadShoppingList()
  }, [])

  const removeItem = async (id: number) => {
    try {
      await api.delete(`http://127.0.0.1:8000/shopping/${id}`)
      setItems(current => current.filter(item => item.id !== id))
    } catch (err) {
      console.error('Failed to remove shopping item:', err)
      alert('Could not remove this item.')
    }
  }

  const getProduct = (productId: number | null) => {
    return products.find(product => product.id === productId)
  }

  const getStockStatus = (quantity?: number) => {
    if (quantity === undefined) return 'Product unavailable'
    if (quantity === 0) return 'Out of Stock'
    if (quantity <= 2) return 'Low Stock'
    return 'In Stock'
  }

  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">
      <div className="mb-8">
        <h2 className="text-2xl font-bold">Shopping List</h2>
        <p className="mt-1 text-sm text-slate-500">
          Products that need to be purchased.
        </p>
      </div>

      <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm text-slate-500">Total items to purchase</p>
        <p className="mt-2 text-3xl font-bold">{items.length}</p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-100 p-5 dark:border-slate-800">
          <ShoppingCart size={20} className="text-green-600" />
          <h3 className="font-bold">Your Shopping Items</h3>
        </div>

        {loading ? (
          <div className="flex justify-center gap-2 p-12 text-slate-500">
            <LoaderCircle size={20} className="animate-spin" />
            Loading shopping list...
          </div>
        ) : error ? (
          <p className="p-8 text-center text-red-500">{error}</p>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <ShoppingCart size={40} className="mx-auto mb-3 text-slate-300" />
            <p className="font-semibold">Your shopping list is empty.</p>
            <p className="mt-2 text-sm text-slate-500">
              Low-stock products will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800">
                <tr>
                  <th className="px-5 py-4">Product</th>
                  <th className="px-5 py-4">Current Quantity</th>
                  <th className="px-5 py-4">Stock Status</th>
                  <th className="px-5 py-4">Action</th>
                </tr>
              </thead>

              <tbody>
                {items.map(item => {
                  const product = getProduct(item.product_id)
                  const quantity = product?.quantity
                  const status = getStockStatus(quantity)

                  return (
                    <tr
                      key={item.id}
                      className="border-t border-slate-100 dark:border-slate-800"
                    >
                      <td className="px-5 py-4 font-semibold">
                        {item.product_name}
                      </td>

                      <td className="px-5 py-4">
                        {quantity !== undefined
                          ? `${quantity} ${product?.unit}`
                          : 'Unavailable'}
                      </td>

                      <td className="px-5 py-4">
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

                      <td className="px-5 py-4">
                        <button
                          onClick={() => removeItem(item.id)}
                          className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                          aria-label={`Remove ${item.product_name}`}
                        >
                          <Trash2 size={18} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export default ShoppingList
