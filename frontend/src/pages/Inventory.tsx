
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'
import { Plus, Search, Pencil, Trash2, Package, X, Camera, LoaderCircle } from 'lucide-react'
import { useInventory } from '../context/InventoryContext'
import type { Product } from '../context/InventoryContext'

const emptyForm = {
  name: '',
  brand: '',
  barcode: '',
  category: 'Groceries',
  quantity: '1',
  unit: 'Pieces',
  expiry: '',
  price: '0',
}

type LookupProduct = {
  name?: string
  brand?: string
  category?: string
}

async function lookupBarcode(barcode: string): Promise<LookupProduct | null> {
  try {
    const response = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json`
    )

    if (!response.ok) return null

    const data = await response.json()

    if (data.status !== 1 || !data.product) return null

    const product = data.product

    const categoryText = `${product.categories || ''} ${(product.categories_tags || []).join(' ')}`.toLowerCase()

    let category = 'Groceries'

    if (/dairy|milk|cheese|yogurt|butter/.test(categoryText)) category = 'Dairy'
    else if (/bread|bakery|pastry/.test(categoryText)) category = 'Bakery'
    else if (/beverage|drink|juice|water|soda/.test(categoryText)) category = 'Beverages'
    else if (/vegetable|tomato|potato|onion/.test(categoryText)) category = 'Vegetables'

    return {
      name: product.product_name || product.product_name_en || '',
      brand: product.brands || '',
      category,
    }
  } catch {
    return null
  }
}

function Inventory() {
  const {
    products,
    addProduct,
    editProduct,
    deleteProduct,
    updateQuantity,
    addFormRequest,
    searchQuery,
    setSearchQuery
  } = useInventory()

  const [category, setCategory] = useState('All')
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [formError, setFormError] = useState('')
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scanError, setScanError] = useState('')
  const [lookupStatus, setLookupStatus] = useState('')
  const [lookingUp, setLookingUp] = useState(false)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const scannerControls = useRef<{ stop: () => void } | null>(null)

  useEffect(() => {
    if (addFormRequest > 0) {
      setEditingId(null)
      setForm(emptyForm)
      setFormError('')
      setLookupStatus('')
      setShowForm(true)
    }
  }, [addFormRequest])

  useEffect(() => {
    if (!scannerOpen || !videoRef.current) return

    let active = true
    setScanError('')

    const reader = new BrowserMultiFormatReader()

    reader.decodeFromVideoDevice(undefined, videoRef.current, (result, _error, controls) => {
      scannerControls.current = controls

      if (!active || !result) return

      const barcode = result.getText()

      active = false
      controls.stop()
      scannerControls.current = null
      setScannerOpen(false)
      setForm(current => ({ ...current, barcode }))
      setLookupStatus(`Barcode ${barcode} scanned. Looking up product...`)
      setLookingUp(true)

      void lookupBarcode(barcode).then(found => {
        if (found) {
          setForm(current => ({
            ...current,
            name: found.name || current.name,
            brand: found.brand || current.brand,
            category: found.category || current.category,
          }))

          setLookupStatus(found.name
            ? `Product found: ${found.name}. Check the details and enter quantity, expiry date and price.`
            : 'Barcode found, but the product name is missing in the database. Enter it manually.')
        } else {
          setLookupStatus('Barcode scanned, but product details were not found. Enter the product name manually.')
        }
      }).finally(() => setLookingUp(false))
    }).catch(() => {
      if (active) {
        setScanError('Could not start the camera. Allow camera permission and use localhost or HTTPS.')
      }
    })

    return () => {
      active = false
      scannerControls.current?.stop()
      scannerControls.current = null
    }
  }, [scannerOpen])

  const filteredProducts = useMemo(() => products.filter(product => {
    const searchText = `${product.name} ${product.brand || ''} ${product.barcode || ''}`.toLowerCase()

    const matchesSearch = searchText.includes(searchQuery.toLowerCase())
    const matchesCategory = category === 'All' || product.category === category

    return matchesSearch && matchesCategory
  }), [products, searchQuery, category])

  const openAddForm = () => {
    setEditingId(null)
    setForm(emptyForm)
    setFormError('')
    setLookupStatus('')
    setShowForm(true)
  }

  const openEditForm = (product: Product) => {
    setEditingId(product.id)
    setFormError('')

    setForm({
      name: product.name,
      brand: product.brand || '',
      barcode: product.barcode || '',
      category: product.category,
      quantity: String(product.quantity),
      unit: product.unit,
      expiry: product.expiry,
      price: String(product.price),
    })

    setLookupStatus('')
    setShowForm(true)
  }

  // FRONTEND FORM VALIDATION

  const saveProduct = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError('')

    const name = form.name.trim()
    const categoryValue = form.category.trim()
    const unitValue = form.unit.trim()
    const quantity = Number(form.quantity)
    const unitPrice = Number(form.price)

    if (!name) {
      setFormError('Product name is required.')
      return
    }

    if (!categoryValue) {
      setFormError('Please select a category.')
      return
    }

    if (!form.quantity.trim() || !Number.isFinite(quantity) || quantity < 0) {
      setFormError('Quantity must be 0 or greater.')
      return
    }

    if (!unitValue) {
      setFormError('Please select a unit.')
      return
    }

    if (!form.price.trim() || !Number.isFinite(unitPrice) || unitPrice < 0) {
      setFormError('Price per unit must be 0 or greater.')
      return
    }

    const dateParts = form.expiry.split('-').map(Number)
    const [year, month, day] = dateParts
    const expiryDate = new Date(year, month - 1, day)

    const validExpiry =
      /^\d{4}-\d{2}-\d{2}$/.test(form.expiry) &&
      dateParts.length === 3 &&
      expiryDate.getFullYear() === year &&
      expiryDate.getMonth() === month - 1 &&
      expiryDate.getDate() === day

    if (!validExpiry) {
      setFormError('Please select a valid expiry date.')
      return
    }

    const productData = {
      name,
      brand: form.brand.trim() || undefined,
      barcode: form.barcode.trim() || undefined,
      category: categoryValue,
      quantity,
      unit: unitValue,
      expiry: form.expiry,
      price: unitPrice,
    }

    if (editingId !== null) {
      editProduct(editingId, productData)
    } else {
      addProduct(productData)
    }

    setShowForm(false)
    setEditingId(null)
    setForm(emptyForm)
    setFormError('')
    setScannerOpen(false)
  }

  const handleDelete = (id: number) => {
    if (window.confirm('Are you sure you want to delete this product?')) {
      deleteProduct(id)
    }
  }

  const quantityNumber = Number(form.quantity)
  const unitPriceNumber = Number(form.price)

  const totalPrice = Number.isFinite(quantityNumber) && Number.isFinite(unitPriceNumber)
    ? quantityNumber * unitPriceNumber
    : 0

  const money = (value: number) => value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })

  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">

      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Inventory Management</h2>
          <p className="mt-1 text-sm text-slate-500">
            Manage and monitor your household products.
          </p>
        </div>

        <button onClick={openAddForm} className="flex items-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white hover:bg-green-700">
          <Plus size={18} />Add Product
        </button>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat title="Total Products" value={products.length} />
        <Stat title="Total Units" value={products.reduce((sum, product) => sum + product.quantity, 0)} />
        <Stat title="Categories" value={new Set(products.map(product => product.category)).size} />
      </div>

      <div className="mb-6 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={searchQuery}
            onChange={event => setSearchQuery(event.target.value)}
            placeholder="Search products, brands or barcode..."
            className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-10 pr-4 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        <select
          value={category}
          onChange={event => setCategory(event.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-900"
        >
          <option>All</option>
          <option>Groceries</option>
          <option>Dairy</option>
          <option>Bakery</option>
          <option>Beverages</option>
          <option>Vegetables</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-100 p-5 dark:border-slate-800">
          <Package className="text-green-600" size={20} />
          <h3 className="font-bold">Your Products</h3>
          <span className="ml-auto text-xs text-slate-500">
            {filteredProducts.length} products
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[950px] text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800/60">
              <tr>
                {['Product', 'Category', 'Quantity', 'Expiry Date', 'Unit Price', 'Total Cost', 'Actions'].map(item => (
                  <th key={item} className="px-5 py-4 font-medium">{item}</th>
                ))}
              </tr>
            </thead>

            <tbody>
              {filteredProducts.map(product => (
                <tr key={product.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-5 py-4 font-semibold">
                    {product.name}
                    {product.brand && (
                      <span className="mt-1 block text-xs font-normal text-slate-500">
                        {product.brand}
                      </span>
                    )}
                  </td>

                  <td className="px-5 py-4 text-slate-500">{product.category}</td>

                  <td className="px-5 py-4">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => updateQuantity(product.id, -1)}
                        className="rounded-md border px-2 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                        aria-label={`Decrease ${product.name}`}
                      >
                        −
                      </button>

                      <span className="min-w-12 text-center">
                        {product.quantity} {product.unit}
                      </span>

                      <button
                        onClick={() => updateQuantity(product.id, 1)}
                        className="rounded-md border px-2 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                        aria-label={`Increase ${product.name}`}
                      >
                        +
                      </button>
                    </div>
                  </td>

                  <td className="px-5 py-4 text-slate-500">{product.expiry}</td>
                  <td className="px-5 py-4">₹{money(product.price)} / {product.unit}</td>
                  <td className="px-5 py-4 font-medium">₹{money(product.quantity * product.price)}</td>

                  <td className="px-5 py-4">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => openEditForm(product)}
                        className="rounded-lg p-2 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950"
                        aria-label={`Edit ${product.name}`}
                      >
                        <Pencil size={17} />
                      </button>

                      <button
                        onClick={() => handleDelete(product.id)}
                        className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                        aria-label={`Delete ${product.name}`}
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-slate-500">
                    No products found. Try another search or add a product.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/50 p-4">
          <div className="my-auto w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900">

            <div className="mb-6 flex items-center justify-between">
              <h3 className="text-xl font-bold">
                {editingId !== null ? 'Edit Product' : 'Add New Product'}
              </h3>

              <button
                onClick={() => {
                  setShowForm(false)
                  setScannerOpen(false)
                  setFormError('')
                }}
                className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close form"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={saveProduct} noValidate className="space-y-4">

              {formError && (
                <p className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-600 dark:bg-red-950/30 dark:text-red-400">
                  {formError}
                </p>
              )}

              {editingId === null && (
                <button
                  type="button"
                  onClick={() => {
                    setScanError('')
                    setLookupStatus('')
                    setScannerOpen(true)
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-700 hover:bg-green-100 dark:border-green-900 dark:bg-green-950/30 dark:text-green-400"
                >
                  <Camera size={18} />Scan Barcode with Camera
                </button>
              )}

              {scannerOpen && (
                <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                  <video ref={videoRef} className="max-h-64 w-full rounded-lg bg-black object-cover" muted playsInline />
                  <p className="text-xs text-slate-500">
                    Hold the barcode inside the camera view. Allow camera permission if prompted.
                  </p>

                  {scanError && <p className="text-sm text-red-600">{scanError}</p>}

                  <button
                    type="button"
                    onClick={() => {
                      scannerControls.current?.stop()
                      scannerControls.current = null
                      setScannerOpen(false)
                    }}
                    className="w-full rounded-lg border py-2 text-sm"
                  >
                    Close camera
                  </button>
                </div>
              )}

              {lookingUp && (
                <p className="flex items-center gap-2 text-sm text-slate-500">
                  <LoaderCircle size={16} className="animate-spin" />
                  Looking up product details...
                </p>
              )}

              {lookupStatus && (
                <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
                  {lookupStatus}
                </p>
              )}

              <FormField label="Product Name">
                <input
                  value={form.name}
                  onChange={event => setForm({ ...form, name: event.target.value })}
                  placeholder="e.g. Fresh Milk"
                  className={fieldClass}
                />
              </FormField>

              <FormField label="Brand (optional)">
                <input
                  value={form.brand}
                  onChange={event => setForm({ ...form, brand: event.target.value })}
                  placeholder="e.g. Amul"
                  className={fieldClass}
                />
              </FormField>

              <FormField label="Barcode (optional)">
                <input
                  value={form.barcode}
                  onChange={event => setForm({ ...form, barcode: event.target.value })}
                  placeholder="Scanned barcode number"
                  className={fieldClass}
                />
              </FormField>

              <div className="grid grid-cols-2 gap-4">
                <FormField label="Category">
                  <select
                    value={form.category}
                    onChange={event => setForm({ ...form, category: event.target.value })}
                    className={fieldClass}
                  >
                    <option>Groceries</option>
                    <option>Dairy</option>
                    <option>Bakery</option>
                    <option>Beverages</option>
                    <option>Vegetables</option>
                  </select>
                </FormField>

                <FormField label="Quantity">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.quantity}
                    onChange={event => setForm({ ...form, quantity: event.target.value })}
                    className={fieldClass}
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <FormField label="Unit">
                  <select
                    value={form.unit}
                    onChange={event => setForm({ ...form, unit: event.target.value })}
                    className={fieldClass}
                  >
                    <option>Pieces</option>
                    <option>Kg</option>
                    <option>g</option>
                    <option>L</option>
                    <option>ml</option>
                    <option>Pack</option>
                    <option>Bottles</option>
                  </select>
                </FormField>

                <FormField label="Price per unit (₹)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.price}
                    onChange={event => setForm({ ...form, price: event.target.value })}
                    className={fieldClass}
                  />
                </FormField>
              </div>

              <div className="rounded-xl bg-green-50 p-4 dark:bg-green-950/30">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-green-700 dark:text-green-400">Total price</span>
                  <strong className="text-lg text-green-700 dark:text-green-400">
                    ₹{money(totalPrice)}
                  </strong>
                </div>

                <p className="mt-1 text-xs text-green-700/80 dark:text-green-400/80">
                  {money(quantityNumber || 0)} × ₹{money(unitPriceNumber || 0)} per {form.unit}
                </p>
              </div>

              <FormField label="Expiry Date">
                <input
                  type="date"
                  value={form.expiry}
                  onChange={event => setForm({ ...form, expiry: event.target.value })}
                  className={fieldClass}
                />
              </FormField>

              <div className="flex gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false)
                    setScannerOpen(false)
                    setFormError('')
                  }}
                  className="flex-1 rounded-xl border border-slate-200 py-3 text-sm font-semibold dark:border-slate-700"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="flex-1 rounded-xl bg-green-600 py-3 text-sm font-semibold text-white hover:bg-green-700"
                >
                  {editingId !== null ? 'Save Changes' : 'Add Product'}
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

    </div>
  )
}

const fieldClass = 'w-full rounded-xl border border-slate-200 bg-white p-3 text-sm outline-none focus:border-green-500 dark:border-slate-700 dark:bg-slate-800'

function Stat({ title, value }: { title: string; value: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-sm text-slate-500">{title}</p>
      <p className="mt-2 text-2xl font-bold">{value.toLocaleString('en-IN')}</p>
    </div>
  )
}

function FormField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium">{label}</label>
      {children}
    </div>
  )
}

export default Inventory
