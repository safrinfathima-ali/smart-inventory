import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Wallet, Plus, Trash2, ShoppingBag, TrendingUp, X, Receipt,
  Camera, Upload, ScanText, LoaderCircle, RotateCcw, Pencil,
} from 'lucide-react'
import { createWorker } from 'tesseract.js'
import api from '../services/api'

type Purchase = {
  id: number
  product_name: string
  category: string
  quantity: number
  unit: string
  unit_price: number
  total_price: number
  purchase_date: string
  platform?: string | null
  bill_reference?: string | null
}

type Summary = {
  total_spending: number
  today_spending: number
  monthly_spending: number
  purchase_count: number
}

type ReceiptItem = {
  id: number
  name: string
  quantity: string
  price: string
}

const categories = [
  'Food & Groceries',
  'Personal Care',
  'Cleaning & Home Care',
  'Stationery',
  'Household Essentials',
  'Other',
]

const units = ['Pieces', 'Kg', 'g', 'L', 'ml', 'Pack', 'Bottles']

const today = () => {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const createEmptyForm = () => ({
  product_name: '',
  category: 'Food & Groceries',
  quantity: '1',
  unit: 'Pieces',
  unit_price: '',
  purchase_date: today(),
  platform: '',
  bill_reference: '',
})

const money = (value: number) =>
  `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`

const fieldClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-green-600 dark:border-slate-700 dark:bg-slate-800'

function parseReceipt(text: string): ReceiptItem[] {
  const ignored = [
    'subtotal', 'grand total', 'total', 'tax', 'gst', 'cgst',
    'sgst', 'discount', 'cash', 'change', 'balance', 'round off',
    'invoice', 'receipt', 'thank you', 'amount tendered',
    'cashier', 'date', 'time', 'phone', 'address', 'bill no',
    'customer', 'd-mart', 'dmart', 'mart',
  ]

  const results: ReceiptItem[] = []
  const lines = text.split(/\r?\n/)

  lines.forEach((rawLine, index) => {
    const line = rawLine.replace(/\s+/g, ' ').trim()

    if (!line || ignored.some(word => line.toLowerCase().includes(word))) {
      return
    }

    const match = line.match(
      /(?:₹|Rs\.?|INR)?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*$/i
    )

    if (!match || match.index === undefined) return

    const name = line.slice(0, match.index)
      .replace(/^[\d.\*#\-\s]+/, '')
      .replace(/[|:;]+$/, '')
      .trim()

    const price = Number(match[1].replace(/,/g, ''))

    if (!name || name.length < 2 || !Number.isFinite(price) || price <= 0) {
      return
    }

    results.push({
      id: Date.now() + index,
      name,
      quantity: '1',
      price: price.toFixed(2),
    })
  })

  return results
}

function extractReceiptDate(text: string): string | null {
  const patterns = [
    /\b(\d{2})[/-](\d{2})[/-](\d{4})\b/,
    /\b(\d{4})[/-](\d{2})[/-](\d{2})\b/,
  ]

  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (!match) continue

    let year: number
    let month: number
    let day: number

    if (match[1].length === 4) {
      year = Number(match[1])
      month = Number(match[2])
      day = Number(match[3])
    } else {
      day = Number(match[1])
      month = Number(match[2])
      year = Number(match[3])
    }

    const date = new Date(year, month - 1, day)

    if (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    ) {
      const value = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      if (value <= today()) return value
    }
  }

  return null
}

function extractStore(text: string): string {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)

  const store = lines.find(line =>
    /d[\s-]?mart/i.test(line)
  )

  return store ? 'DMart' : 'Receipt'
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
        {label}
      </span>
      {children}
    </label>
  )
}

function SummaryCard({
  title,
  value,
  icon: Icon,
}: {
  title: string
  value: string
  icon: typeof Wallet
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-500">{title}</span>
        <Icon size={18} className="text-green-600" />
      </div>
      <p className="mt-2 text-xl font-bold">{value}</p>
    </div>
  )
}

function Spending() {
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [summary, setSummary] = useState<Summary>({
    total_spending: 0,
    today_spending: 0,
    monthly_spending: 0,
    purchase_count: 0,
  })

  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [form, setForm] = useState(createEmptyForm)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [ocrLoading, setOcrLoading] = useState(false)
  const [ocrMessage, setOcrMessage] = useState('')
  const [receiptItems, setReceiptItems] = useState<ReceiptItem[]>([])
  const [receiptTotal, setReceiptTotal] = useState('')
  const [receiptCategory, setReceiptCategory] = useState('Food & Groceries')
  const [receiptDate, setReceiptDate] = useState(today())
  const [receiptPlatform, setReceiptPlatform] = useState('')
  const [savingReceipt, setSavingReceipt] = useState(false)

  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [cameraLoading, setCameraLoading] = useState(false)

  const cameraInput = useRef<HTMLInputElement>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const loadData = async () => {
    try {
      const [purchaseResponse, summaryResponse] = await Promise.all([
        api.get('/spending/'),
        api.get('/spending/summary'),
      ])

      setPurchases(purchaseResponse.data)
      setSummary(summaryResponse.data)
      setError('')
    } catch {
      setError('Could not load spending data. Check your backend.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadData()
  }, [])

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach(track => track.stop())
    }
  }, [])

  const categoryTotals = useMemo(() => {
    const totals: Record<string, number> = {}

    purchases.forEach(purchase => {
      totals[purchase.category] =
        (totals[purchase.category] || 0) + purchase.total_price
    })

    return Object.entries(totals).sort((a, b) => b[1] - a[1])
  }, [purchases])

  const openForm = () => {
    setEditingId(null)
    setForm(createEmptyForm())
    setError('')
    setShowForm(true)
  }

  const openEditForm = (purchase: Purchase) => {
    setEditingId(purchase.id)
    setForm({
      product_name: purchase.product_name,
      category: purchase.category,
      quantity: String(purchase.quantity),
      unit: purchase.unit,
      unit_price: String(purchase.unit_price),
      purchase_date: purchase.purchase_date,
      platform: purchase.platform || '',
      bill_reference: purchase.bill_reference || '',
    })
    setError('')
    setShowForm(true)
  }

  const closeForm = () => {
    if (saving) return
    setShowForm(false)
    setEditingId(null)
    setForm(createEmptyForm())
    setError('')
  }

  const validateDate = (date: string) => {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return false
    }

    const parsed = new Date(`${date}T00:00:00`)

    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.getFullYear() === Number(date.slice(0, 4)) &&
      parsed.getMonth() + 1 === Number(date.slice(5, 7)) &&
      parsed.getDate() === Number(date.slice(8, 10)) &&
      date <= today()
    )
  }

  const savePurchase = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')

    const name = form.product_name.trim()
    const quantity = Number(form.quantity)
    const unitPrice = Number(form.unit_price)

    if (!name) {
      setError('Enter a product name.')
      return
    }

    if (!Number.isFinite(quantity) || quantity <= 0) {
      setError('Enter a valid quantity greater than zero.')
      return
    }

    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setError('Enter a valid price.')
      return
    }

    if (!categories.includes(form.category)) {
      setError('Select a valid category.')
      return
    }

    if (!units.includes(form.unit)) {
      setError('Select a valid unit.')
      return
    }

    if (!validateDate(form.purchase_date)) {
      setError('Purchase date cannot be in the future.')
      return
    }

    const totalPrice = Number((quantity * unitPrice).toFixed(2))

    const payload = {
      product_name: name,
      category: form.category,
      quantity,
      unit: form.unit,
      unit_price: unitPrice,
      total_price: totalPrice,
      purchase_date: form.purchase_date,
      platform: form.platform.trim() || null,
      bill_reference: form.bill_reference.trim() || null,
    }

    setSaving(true)

    try {
      if (editingId !== null) {
        await api.put(`/spending/${editingId}`, payload)
      } else {
        await api.post('/spending/', payload)
      }

      setForm(createEmptyForm())
      setEditingId(null)
      setShowForm(false)
      await loadData()
    } catch (err: unknown) {
      const response = (err as {
        response?: { data?: { detail?: unknown } }
      }).response

      const detail = response?.data?.detail

      setError(
        typeof detail === 'string'
          ? detail
          : Array.isArray(detail)
            ? detail.map((item: { msg?: string }) => item.msg || 'Invalid field').join(', ')
            : 'Could not save purchase. Check your details and backend.'
      )
    } finally {
      setSaving(false)
    }
  }

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null

    if (videoRef.current) {
      videoRef.current.srcObject = null
    }

    setCameraOpen(false)
    setCameraLoading(false)
  }

  const startCamera = async () => {
    setCameraError('')
    setCameraLoading(true)
    setCameraOpen(true)

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access is not supported. Use Chrome on localhost or HTTPS.')
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })

      streamRef.current = stream

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }

      setCameraLoading(false)
    } catch (err) {
      const cameraErr = err as Error

      setCameraError(
        cameraErr.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in Chrome site settings.'
          : cameraErr.name === 'NotFoundError'
            ? 'No camera was found on this device.'
            : cameraErr.message || 'Could not open camera.'
      )

      setCameraLoading(false)
    }
  }

  const captureReceipt = async () => {
    const video = videoRef.current
    const canvas = canvasRef.current

    if (!video || !canvas || !video.videoWidth) {
      setCameraError('Camera is not ready. Please wait and try again.')
      return
    }

    canvas.width = video.videoWidth
    canvas.height = video.videoHeight

    const context = canvas.getContext('2d')

    if (!context) {
      setCameraError('Could not capture the image.')
      return
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise<Blob | null>(resolve => {
      canvas.toBlob(resolve, 'image/jpeg', 0.95)
    })

    if (!blob) {
      setCameraError('Could not create receipt image.')
      return
    }

    const file = new File(
      [blob],
      `receipt-${Date.now()}.jpg`,
      { type: 'image/jpeg' }
    )

    stopCamera()
    await scanReceipt(file)
  }

  const scanReceipt = async (file?: File) => {
    if (!file) return

    if (!file.type.startsWith('image/')) {
      setError('Please select a receipt image.')
      return
    }

    setError('')
    setOcrMessage('')
    setReceiptItems([])
    setReceiptTotal('')
    setOcrLoading(true)

    let worker: Awaited<ReturnType<typeof createWorker>> | undefined

    try {
      setOcrMessage('Preparing receipt recognition...')

      worker = await createWorker('eng')

      setOcrMessage('Reading receipt text. This may take a little time...')

      const result = await worker.recognize(file)
      const text = result.data.text

      const items = parseReceipt(text)

      const totalMatch = text.match(
        /(?:grand\s*)?total\s*[:\-]?\s*(?:₹|Rs\.?|INR)?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/i
      )

      if (totalMatch) {
        setReceiptTotal(totalMatch[1].replace(/,/g, ''))
      }

      const detectedDate = extractReceiptDate(text)

      setReceiptItems(items)
      setReceiptDate(detectedDate || today())
      setReceiptPlatform(extractStore(text))

      if (items.length === 0) {
        setOcrMessage(
          'No clear product prices were detected. Try a sharper, well-lit image or enter the purchase manually.'
        )
      } else {
        setOcrMessage(
          `Found ${items.length} possible item(s). Review and correct them before saving.`
        )
      }
    } catch {
      setError('Receipt recognition failed. Please try another image.')
    } finally {
      if (worker) {
        await worker.terminate()
      }

      setOcrLoading(false)
    }
  }

  const updateReceiptItem = (
    id: number,
    field: 'name' | 'price' | 'quantity',
    value: string
  ) => {
    setReceiptItems(items =>
      items.map(item =>
        item.id === id ? { ...item, [field]: value } : item
      )
    )
  }

  const removeReceiptItem = (id: number) => {
    setReceiptItems(items => items.filter(item => item.id !== id))
  }

  const saveReceiptItems = async () => {
    if (receiptItems.length === 0) {
      setError('There are no receipt items to save.')
      return
    }

    if (!categories.includes(receiptCategory)) {
      setError('Select a valid receipt category.')
      return
    }

    if (!validateDate(receiptDate)) {
      setError('Receipt date cannot be in the future.')
      return
    }

    const invalidItem = receiptItems.find(
      item =>
        !item.name.trim() ||
        !Number.isFinite(Number(item.price)) ||
        Number(item.price) < 0 ||
        !Number.isFinite(Number(item.quantity)) ||
        Number(item.quantity) <= 0
    )

    if (invalidItem) {
      setError('Check every product name, quantity and price before saving.')
      return
    }

    setSavingReceipt(true)
    setError('')

    try {
      for (const item of receiptItems) {
        const price = Number(Number(item.price).toFixed(2))
        const quantity = Number(item.quantity)
        const unitPrice = Number((price / quantity).toFixed(2))

        await api.post('/spending/', {
          product_name: item.name.trim(),
          category: receiptCategory,
          quantity,
          unit: 'Pieces',
          unit_price: unitPrice,
          total_price: price,
          purchase_date: receiptDate,
          platform: receiptPlatform.trim() || 'Receipt',
          bill_reference: null,
        })
      }

      setReceiptItems([])
      setReceiptTotal('')
      setOcrMessage('Receipt items saved successfully.')
      await loadData()
    } catch {
      setError(
        'Some receipt items could not be saved. Refresh the page and check your purchase records before trying again.'
      )
    } finally {
      setSavingReceipt(false)
    }
  }

  const deletePurchase = async (id: number) => {
    if (!window.confirm('Delete this purchase record?')) return

    try {
      await api.delete(`/spending/${id}`)
      await loadData()
    } catch {
      setError('Could not delete purchase.')
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-slate-500">Loading spending...</div>
  }

  return (
    <div className="mx-auto max-w-7xl p-5 md:p-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Household Spending</h2>
          <p className="mt-1 text-sm text-slate-500">
            Track all your household purchases in one place.
          </p>
        </div>

        <button
          onClick={openForm}
          className="flex items-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white hover:bg-green-700"
        >
          <Plus size={18} /> Add Purchase
        </button>
      </div>

      {error && (
        <div className="mb-5 flex items-center justify-between rounded-xl bg-red-50 p-4 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
          <span>{error}</span>
          <button onClick={() => setError('')} aria-label="Dismiss error">
            <X size={17} />
          </button>
        </div>
      )}

      <section className="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center gap-2">
          <ScanText size={21} className="text-green-600" />
          <div>
            <h3 className="font-bold">Scan a Shopping Receipt</h3>
            <p className="text-xs text-slate-500">
              Capture a receipt using your camera or upload an existing image.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void startCamera()}
            disabled={ocrLoading || cameraLoading}
            className="flex items-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
          >
            <Camera size={18} /> Take Receipt Photo
          </button>

          <button
            type="button"
            onClick={() => uploadInput.current?.click()}
            disabled={ocrLoading}
            className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <Upload size={18} /> Upload Receipt
          </button>

          <input
            ref={cameraInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
          />

          <input
            ref={uploadInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={event => {
              void scanReceipt(event.target.files?.[0])
              event.target.value = ''
            }}
          />
        </div>

        {cameraOpen && (
          <div className="mt-6 rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="font-semibold">Receipt Camera</h4>
              <button
                type="button"
                onClick={stopCamera}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close camera"
              >
                <X size={20} />
              </button>
            </div>

            {cameraError && (
              <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
                {cameraError}
              </p>
            )}

            {cameraLoading && (
              <p className="flex items-center gap-2 py-8 text-sm text-slate-500">
                <LoaderCircle size={18} className="animate-spin" />
                Opening camera...
              </p>
            )}

            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full rounded-xl bg-black ${cameraLoading || cameraError ? 'hidden' : 'block'}`}
            />

            <canvas ref={canvasRef} className="hidden" />

            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void captureReceipt()}
                disabled={cameraLoading || !!cameraError}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              >
                <Camera size={18} /> Capture Receipt
              </button>

              <button
                type="button"
                onClick={() => {
                  stopCamera()
                  void startCamera()
                }}
                disabled={cameraLoading}
                className="rounded-xl border border-slate-200 px-4 py-3 dark:border-slate-700"
                aria-label="Restart camera"
              >
                <RotateCcw size={18} />
              </button>
            </div>
          </div>
        )}

        {ocrLoading && (
          <p className="mt-4 flex items-center gap-2 text-sm text-green-700 dark:text-green-400">
            <LoaderCircle size={17} className="animate-spin" />
            {ocrMessage}
          </p>
        )}

        {!ocrLoading && ocrMessage && (
          <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">
            {ocrMessage}
          </p>
        )}

        {receiptItems.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-700">
            <h4 className="mb-3 font-semibold">Review Extracted Items</h4>

            <p className="mb-4 text-xs text-slate-500">
              OCR can make mistakes. Correct the names, quantities and prices before saving.
            </p>

            <div className="mb-4 grid gap-4 sm:grid-cols-2">
              <Field label="Purchase Date">
                <input
                  type="date"
                  max={today()}
                  value={receiptDate}
                  onChange={event => setReceiptDate(event.target.value)}
                  className={fieldClass}
                />
              </Field>

              <Field label="Category for these items">
                <select
                  value={receiptCategory}
                  onChange={event => setReceiptCategory(event.target.value)}
                  className={fieldClass}
                >
                  {categories.map(category => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
              </Field>

              <Field label="Store / Platform">
                <input
                  value={receiptPlatform}
                  onChange={event => setReceiptPlatform(event.target.value)}
                  placeholder="e.g. DMart"
                  className={fieldClass}
                />
              </Field>

              <Field label="Receipt Total (detected)">
                <input
                  type="number"
                  min="0"
                  value={receiptTotal}
                  onChange={event => setReceiptTotal(event.target.value)}
                  placeholder="Total amount"
                  className={fieldClass}
                />
              </Field>
            </div>

            <div className="space-y-3">
              {receiptItems.map(item => (
                <div
                  key={item.id}
                  className="grid grid-cols-[1fr_75px_105px_40px] items-end gap-2"
                >
                  <Field label="Product">
                    <input
                      value={item.name}
                      onChange={event =>
                        updateReceiptItem(item.id, 'name', event.target.value)
                      }
                      className={fieldClass}
                    />
                  </Field>

                  <Field label="Qty">
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={item.quantity}
                      onChange={event =>
                        updateReceiptItem(item.id, 'quantity', event.target.value)
                      }
                      className={fieldClass}
                    />
                  </Field>

                  <Field label="Price (₹)">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.price}
                      onChange={event =>
                        updateReceiptItem(item.id, 'price', event.target.value)
                      }
                      className={fieldClass}
                    />
                  </Field>

                  <button
                    type="button"
                    onClick={() => removeReceiptItem(item.id)}
                    aria-label="Remove receipt item"
                    className="mb-1 rounded-xl p-3 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold">
                Extracted items total:{' '}
                {money(
                  receiptItems.reduce(
                    (sum, item) => sum + (Number(item.price) || 0),
                    0
                  )
                )}
              </p>

              <button
                type="button"
                onClick={() => void saveReceiptItems()}
                disabled={savingReceipt || receiptItems.length === 0}
                className="rounded-xl bg-green-600 px-5 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              >
                {savingReceipt ? 'Saving items...' : 'Save Receipt Items'}
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="mb-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard title="Total Spending" value={money(summary.total_spending)} icon={Wallet} />
        <SummaryCard title="Today's Spending" value={money(summary.today_spending)} icon={ShoppingBag} />
        <SummaryCard title="This Month" value={money(summary.monthly_spending)} icon={TrendingUp} />
        <SummaryCard title="Purchases" value={summary.purchase_count.toString()} icon={Receipt} />
      </div>

      <div className="mb-8 grid gap-6 xl:grid-cols-3">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 xl:col-span-2">
          <div className="mb-5 flex items-center gap-2">
            <Receipt size={20} className="text-green-600" />
            <h3 className="font-bold">Recent Purchases</h3>
          </div>

          <div className="overflow-x-auto">
            {purchases.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No purchases recorded yet. Add a purchase or scan a receipt.
              </p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <th className="pb-3 font-medium">Product</th>
                    <th className="pb-3 font-medium">Category</th>
                    <th className="pb-3 font-medium">Qty</th>
                    <th className="pb-3 font-medium">Date</th>
                    <th className="pb-3 text-right font-medium">Total</th>
                    <th className="pb-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {purchases.map(purchase => (
                    <tr key={purchase.id}>
                      <td className="py-3.5 pr-4 font-medium">
                        <div>{purchase.product_name}</div>
                        {purchase.platform && (
                          <div className="text-xs text-slate-400">
                            {purchase.platform}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 text-slate-600 dark:text-slate-300">
                        {purchase.category}
                      </td>
                      <td className="py-3.5 pr-4 text-slate-600 dark:text-slate-300">
                        {purchase.quantity} {purchase.unit}
                      </td>
                      <td className="py-3.5 pr-4 text-slate-600 dark:text-slate-300">
                        {purchase.purchase_date}
                      </td>
                      <td className="py-3.5 pr-4 text-right font-semibold">
                        {money(purchase.total_price)}
                      </td>
                      <td className="py-3.5 text-right">
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            onClick={() => openEditForm(purchase)}
                            aria-label="Edit purchase"
                            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deletePurchase(purchase.id)}
                            aria-label="Delete purchase"
                            className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-5 font-bold">Spending by Category</h3>

          {categoryTotals.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No category data yet.
            </p>
          ) : (
            <div className="space-y-4">
              {categoryTotals.map(([category, amount]) => {
                const percent =
                  summary.total_spending > 0
                    ? Math.min(100, (amount / summary.total_spending) * 100)
                    : 0

                return (
                  <div key={category}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span className="font-medium">{category}</span>
                      <span className="font-semibold">{money(amount)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-green-600"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-5 flex items-center justify-between">
              <h3 className="text-lg font-bold">
                {editingId !== null ? 'Edit Purchase' : 'Add Purchase'}
              </h3>
              <button
                type="button"
                onClick={closeForm}
                aria-label="Close form"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={e => void savePurchase(e)} className="space-y-4">
              <Field label="Product Name">
                <input
                  required
                  value={form.product_name}
                  onChange={e =>
                    setForm(prev => ({ ...prev, product_name: e.target.value }))
                  }
                  placeholder="e.g. Basmati Rice"
                  className={fieldClass}
                />
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Category">
                  <select
                    value={form.category}
                    onChange={e =>
                      setForm(prev => ({ ...prev, category: e.target.value }))
                    }
                    className={fieldClass}
                  >
                    {categories.map(category => (
                      <option key={category}>{category}</option>
                    ))}
                  </select>
                </Field>

                <Field label="Purchase Date">
                  <input
                    type="date"
                    max={today()}
                    value={form.purchase_date}
                    onChange={e =>
                      setForm(prev => ({ ...prev, purchase_date: e.target.value }))
                    }
                    className={fieldClass}
                  />
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Quantity">
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={form.quantity}
                    onChange={e =>
                      setForm(prev => ({ ...prev, quantity: e.target.value }))
                    }
                    className={fieldClass}
                  />
                </Field>

                <Field label="Unit">
                  <select
                    value={form.unit}
                    onChange={e =>
                      setForm(prev => ({ ...prev, unit: e.target.value }))
                    }
                    className={fieldClass}
                  >
                    {units.map(unit => (
                      <option key={unit}>{unit}</option>
                    ))}
                  </select>
                </Field>

                <Field label="Unit Price (₹)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.unit_price}
                    onChange={e =>
                      setForm(prev => ({ ...prev, unit_price: e.target.value }))
                    }
                    placeholder="0.00"
                    className={fieldClass}
                  />
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Store / Platform">
                  <input
                    value={form.platform}
                    onChange={e =>
                      setForm(prev => ({ ...prev, platform: e.target.value }))
                    }
                    placeholder="Optional"
                    className={fieldClass}
                  />
                </Field>

                <Field label="Bill Reference">
                  <input
                    value={form.bill_reference}
                    onChange={e =>
                      setForm(prev => ({ ...prev, bill_reference: e.target.value }))
                    }
                    placeholder="Optional"
                    className={fieldClass}
                  />
                </Field>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeForm}
                  disabled={saving}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Purchase'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export default Spending