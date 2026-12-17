import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Wallet, Plus, Trash2, TrendingUp, X, Receipt,
  Camera, Upload, ScanText, LoaderCircle, RotateCcw, Pencil, Truck, AlertTriangle,
} from 'lucide-react'
import { createWorker, PSM } from 'tesseract.js'
import * as pdfjsLib from 'pdfjs-dist'
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import api from '../services/api'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker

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

// ─────────────────────────────────────────────────────────────────────────────
// Receipt / invoice extraction engine
//
// Every input (PDF text layer, OCR of a photo, OCR of a scanned PDF, camera
// capture, plain text) is first converted to *positioned words*. One parser then
// works on those words, so upload and camera scanning always share the same
// extraction logic.
// ─────────────────────────────────────────────────────────────────────────────

type Word = {
  text: string
  x0: number
  x1: number
  y0: number
  y1: number
  conf: number // 0-100 (PDF text layer = 100)
  lineKey?: string // set by OCR so Tesseract's own line grouping is respected
}

type Line = { words: Word[]; cy: number; h: number; page: number; text: string }

type ChargeKind = 'charge' | 'discount' | 'tax' | 'rounding'

type ReviewFlags = { name?: string; quantity?: string; price?: string }

type ReceiptItem = {
  id: number
  name: string
  quantity: string
  price: string // line total exactly as printed in the amount column
  unit?: string
  review?: ReviewFlags
}

type ExtraChargeItem = {
  id: number
  label: string
  amount: string
  included: boolean
  kind?: ChargeKind
}

type ParsedReceiptResult = {
  items: ReceiptItem[]
  charges: ExtraChargeItem[]
  headerFound: boolean
  avgConf: number
}

let idSeed = Date.now()
const nextId = () => ++idSeed

const roundTo = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d
const median = (arr: number[]) => {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

// ── Number handling ──────────────────────────────────────────────────────────

type Num = { value: number; decimals: number; digits: number; pct: boolean; repaired: boolean; mult: boolean }

function parseNumberToken(raw: string): Num | null {
  let t = raw.trim()
  if (!t) return null
  let neg = false
  let pct = false
  let repaired = false

  if (/^\(.*\)$/.test(t)) {
    neg = true
    t = t.slice(1, -1)
  }
  t = t.replace(/^(?:₹|rs\.?|inr)\s*/i, '')
  if (/^[-−–]/.test(t)) {
    neg = true
    t = t.slice(1)
  }
  t = t.replace(/^(?:₹|rs\.?|inr)\s*/i, '')
  t = t.replace(/\/-$/, '').replace(/[.,]+$/, '')
  if (t.endsWith('%')) {
    pct = true
    t = t.slice(0, -1)
  }
  if (!t) return null

  const mult = t.match(/^(\d+(?:\.\d+)?)[x×]$/i) || t.match(/^[x×](\d+(?:\.\d+)?)$/i)
  if (mult) {
    const dec = (mult[1].split('.')[1] || '').length
    return { value: Number(mult[1]), decimals: dec, digits: mult[1].replace(/\D/g, '').length, pct: false, repaired: false, mult: true }
  }

  // OCR digit confusions, only for tokens that are clearly meant to be numbers
  if (/^[0-9OoIl|Ss.,]+$/.test(t) && /\d/.test(t)) {
    const digitCount = (t.match(/\d/g) || []).length
    if (digitCount >= t.replace(/[.,]/g, '').length / 2 && /[OoIl|Ss]/.test(t)) {
      t = t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/[Ss]/g, '5')
      repaired = true
    }
  }

  let s: string
  let decimals = 0
  if (/^\d{1,3}(?:,\d{2})*,\d{3}(?:\.\d+)?$/.test(t)) {
    s = t.replace(/,/g, '')
  } else if (/^\d+(?:\.\d+)?$/.test(t)) {
    s = t
  } else if (/^\d+,\d{1,2}$/.test(t)) {
    s = t.replace(',', '.')
  } else {
    return null
  }
  decimals = (s.split('.')[1] || '').length
  const value = Number(s)
  if (!Number.isFinite(value)) return null
  return { value: neg ? -value : value, decimals, digits: s.replace(/\D/g, '').length, pct, repaired, mult: false }
}

const isCode = (n: Num) => n.decimals === 0 && n.digits >= 6 && !n.pct
const isQtyLike = (n: Num) => !n.pct && n.value > 0 && n.value <= 1000 && n.decimals <= 3 && !isCode(n)
const tol = (a: number) => Math.max(0.06, Math.abs(a) * 0.003)
const nearInt = (v: number) => Math.abs(v - Math.round(v)) < 0.0005 * Math.max(1, Math.abs(v))

// ── Tokens ───────────────────────────────────────────────────────────────────

type Tok = {
  kind: 'num' | 'unit' | 'join' | 'text'
  text: string
  parts: Word[]
  x0: number
  x1: number
  cx: number
  conf: number
  num?: Num
  unit?: string
}

const PUNCT_ONLY = /^[|¦_~`'"“”‘’!\\/=+*#<>(){}[\],.;:·•°^\-—–−]+$/
const CURRENCY_ONLY = /^(?:₹|rs\.?|inr)$/i
const JOINER = /^[x×@]$/i
const UNIT_RE = /^(pcs?|nos?|kgs?|gms?|g|grams?|ltrs?|l|litres?|liters?|ml|packs?|pkts?|box|btl|bottles?|each|ea|units?|dz|doz)\.?$/i

function mapUnit(u?: string): string | undefined {
  if (!u) return undefined
  const s = u.toLowerCase().replace(/\.$/, '')
  if (/^kgs?$/.test(s)) return 'Kg'
  if (/^(g|gms?|grams?)$/.test(s)) return 'g'
  if (/^(l|ltrs?|litres?|liters?)$/.test(s)) return 'L'
  if (s === 'ml') return 'ml'
  if (/^(packs?|pkts?|box)$/.test(s)) return 'Pack'
  if (/^(btl|bottles?)$/.test(s)) return 'Bottles'
  if (/^(pcs?|nos?|each|ea|units?|dz|doz)$/.test(s)) return 'Pieces'
  return undefined
}

function tokenize(words: Word[], charW: number): Tok[] {
  const raw = words
    .filter(w => w.text.trim())
    .sort((a, b) => a.x0 - b.x0)
    .filter(w => !PUNCT_ONLY.test(w.text.trim()) && !CURRENCY_ONLY.test(w.text.trim()))

  const toks: Tok[] = raw.map(w => {
    const text = w.text.trim()
    const base = { text, parts: [w], x0: w.x0, x1: w.x1, cx: (w.x0 + w.x1) / 2, conf: w.conf }
    const num = parseNumberToken(text)
    if (num) return { ...base, kind: 'num' as const, num }
    if (JOINER.test(text)) return { ...base, kind: 'join' as const }
    if (UNIT_RE.test(text)) return { ...base, kind: 'unit' as const, unit: text }
    return { ...base, kind: 'text' as const }
  })

  // "2 kg", "500 ml": keep the unit with its number
  const merged: Tok[] = []
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    const nx = toks[i + 1]
    if (t.kind === 'num' && !t.num!.pct && nx && nx.kind === 'unit' && nx.x0 - t.x1 <= 2.5 * charW) {
      merged.push({
        ...t,
        text: `${t.text} ${nx.text}`,
        parts: [...t.parts, ...nx.parts],
        x1: nx.x1,
        cx: (t.x0 + nx.x1) / 2,
        conf: Math.min(t.conf, nx.conf),
        unit: nx.unit,
      })
      i++
    } else {
      merged.push(t)
    }
  }
  return merged
}

// ── Lines ────────────────────────────────────────────────────────────────────

function buildLines(words: Word[], page: number): Line[] {
  const clean = words.filter(w => w.text.trim())
  if (!clean.length) return []
  const medH = median(clean.map(w => w.y1 - w.y0)) || 10

  let groups: Word[][] = []
  if (clean.every(w => w.lineKey !== undefined)) {
    const map = new Map<string, Word[]>()
    for (const w of clean) {
      if (!map.has(w.lineKey!)) map.set(w.lineKey!, [])
      map.get(w.lineKey!)!.push(w)
    }
    groups = [...map.values()]
  } else {
    const sorted = [...clean].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2)
    let current: Word[] = []
    let meanY = 0
    for (const w of sorted) {
      const cy = (w.y0 + w.y1) / 2
      if (current.length && Math.abs(cy - meanY) > 0.5 * medH) {
        groups.push(current)
        current = []
      }
      current.push(w)
      meanY = current.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / current.length
    }
    if (current.length) groups.push(current)
  }

  let lines: Line[] = groups.map(g => {
    const ws = [...g].sort((a, b) => a.x0 - b.x0)
    return {
      words: ws,
      cy: ws.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / ws.length,
      h: median(ws.map(w => w.y1 - w.y0)) || medH,
      page,
      text: ws.map(w => w.text).join(' '),
    }
  })
  lines.sort((a, b) => a.cy - b.cy)

  // OCR sometimes splits one printed row into two "lines" (name | numbers)
  const out: Line[] = []
  for (const ln of lines) {
    const prev = out[out.length - 1]
    if (prev && Math.abs(prev.cy - ln.cy) <= 0.4 * Math.min(prev.h, ln.h)) {
      const pMin = Math.min(...prev.words.map(w => w.x0))
      const pMax = Math.max(...prev.words.map(w => w.x1))
      const lMin = Math.min(...ln.words.map(w => w.x0))
      const lMax = Math.max(...ln.words.map(w => w.x1))
      if (pMax < lMin || lMax < pMin) {
        const ws = [...prev.words, ...ln.words].sort((a, b) => a.x0 - b.x0)
        out[out.length - 1] = {
          words: ws,
          cy: (prev.cy + ln.cy) / 2,
          h: Math.max(prev.h, ln.h),
          page,
          text: ws.map(w => w.text).join(' '),
        }
        continue
      }
    }
    out.push(ln)
  }
  lines = out
  return lines
}

// ── Header (column) detection ────────────────────────────────────────────────

type Role = 'sno' | 'name' | 'hsn' | 'qty' | 'rate' | 'mrp' | 'amount' | 'taxable' | 'tax' | 'disc' | 'uom'
type HCell = { text: string; role: Role | null; x0: number; x1: number; words: number }
type Col = { role: Role; x0: number; x1: number; cx: number }

const normHeader = (s: string) =>
  s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9#]+/g, ' ').replace(/\s+/g, ' ').trim()

function roleOf(raw: string): Role | null {
  const s = normHeader(raw)
  if (!s) return null
  if (/^(taxable( \w+){0,2}|basic value|assessable value)$/.test(s)) return 'taxable'
  if (/^(c ?gst|s ?gst|i ?gst|utgst|gst|tax|cess|vat)( \w+){0,2}$/.test(s)) return 'tax'
  if (/^(disc|discount|dis|savings?|offer)( \w+){0,2}$/.test(s)) return 'disc'
  if (/^(s ?no|sr ?no|sl ?no|sr|sl|sn|no|#|serial( no)?|s n|sr n)$/.test(s)) return 'sno'
  if (/^(hsn|sac|hsn sac|hsn code|sac code|hsn sac code|ean|barcode|sku|item code|code)$/.test(s)) return 'hsn'
  if (/^(qty|quantity|qnty|qty (pcs|nos|units?|kg)|nos|pcs|units|no of units|order qty|ordered qty|billed qty|shipped qty|qty ordered)$/.test(s)) return 'qty'
  if (/^(uom|unit|u m)$/.test(s)) return 'uom'
  if (/^(mrp|m r p|mrp rs|list price|unit mrp)$/.test(s)) return 'mrp'
  if (/^(unit price|rate|price|unit rate|net rate|selling price|sale price|rate per unit|price per unit|basic rate|net price|item price|offer price|our price|per unit|unit cost|rate unit|price unit|s price)$/.test(s)) return 'rate'
  if (/^(amount|amt|total|total amount|total price|net amount|line total|item total|value|total value|net total|gross amount|final amount|bill amount|total payable|payable|total rs|amount rs|net value|line amount|total inr)$/.test(s)) return 'amount'
  if (/^(item|items|item name|item description|description|description of goods|description of goods and services|description of goods services|goods|goods description|product|product name|product description|products|particulars|name|name of item|name of product|article|article name|details|item details|item desc|desc|descriptions?)$/.test(s)) return 'name'
  return null
}

function headerCellsOf(words: Word[], charW: number): HCell[] {
  const ws = [...words].sort((a, b) => a.x0 - b.x0)
  const cells: Word[][] = []
  for (const w of ws) {
    const last = cells[cells.length - 1]
    if (last && w.x0 - last[last.length - 1].x1 <= 1.6 * charW) last.push(w)
    else cells.push([w])
  }
  const out: HCell[] = []
  for (const cell of cells) {
    let i = 0
    let unmatched: Word[] = []
    const flush = () => {
      if (unmatched.length) {
        out.push({
          text: unmatched.map(w => w.text).join(' '),
          role: null,
          x0: unmatched[0].x0,
          x1: unmatched[unmatched.length - 1].x1,
          words: unmatched.length,
        })
        unmatched = []
      }
    }
    while (i < cell.length) {
      let hit = false
      for (let n = Math.min(4, cell.length - i); n >= 1; n--) {
        const slice = cell.slice(i, i + n)
        const text = slice.map(w => w.text).join(' ')
        const role = roleOf(text)
        if (role) {
          flush()
          out.push({ text, role, x0: slice[0].x0, x1: slice[slice.length - 1].x1, words: n })
          i += n
          hit = true
          break
        }
      }
      if (!hit) {
        unmatched.push(cell[i])
        i++
      }
    }
    flush()
  }
  return out
}

const CORE: Role[] = ['name', 'qty', 'rate', 'amount', 'mrp']

function evalHeader(cells: HCell[]): boolean {
  const roles = cells.map(c => c.role).filter((r): r is Role => !!r)
  const core = new Set(roles.filter(r => CORE.includes(r)))
  if (core.size < 2) return false
  if (!roles.includes('qty') && !roles.includes('amount') && !roles.includes('rate')) return false
  const total = cells.reduce((s, c) => s + c.words, 0)
  const matched = cells.filter(c => c.role).reduce((s, c) => s + c.words, 0)
  return matched / Math.max(total, 1) >= 0.5
}

const numericCount = (words: Word[]) => words.filter(w => parseNumberToken(w.text.trim())).length

function mergeStacked(a: HCell[], bWords: Word[], charW: number): { cells: HCell[]; successes: number } {
  const bCells = headerCellsOf(bWords, charW)
  const cells = a.map(c => ({ ...c }))
  let successes = 0
  for (const b of bCells) {
    const bc = (b.x0 + b.x1) / 2
    let best = -1
    let bestD = Infinity
    cells.forEach((c, idx) => {
      const overlap = Math.min(c.x1, b.x1) - Math.max(c.x0, b.x0)
      const d = overlap > 0 ? 0 : Math.abs((c.x0 + c.x1) / 2 - bc)
      if (d < bestD) {
        bestD = d
        best = idx
      }
    })
    if (best >= 0 && bestD <= 2.5 * charW) {
      const mergedText = `${cells[best].text} ${b.text}`
      const role = roleOf(mergedText)
      if (role) {
        cells[best] = {
          text: mergedText,
          role,
          x0: Math.min(cells[best].x0, b.x0),
          x1: Math.max(cells[best].x1, b.x1),
          words: cells[best].words + b.words,
        }
        successes++
      }
    } else if (b.role) {
      cells.push(b)
    }
  }
  cells.sort((p, q) => p.x0 - q.x0)
  return { cells, successes }
}

function tryHeader(lines: Line[], i: number, charW: number): { cols: Col[]; consumed: number } | null {
  const A = lines[i]
  if (numericCount(A.words) >= 2) return null
  const cellsA = headerCellsOf(A.words, charW)
  const B = lines[i + 1]
  const bOk =
    B && B.page === A.page && B.cy - A.cy < 2.4 * A.h && numericCount(B.words) === 0 && B.words.length <= 8

  const toCols = (cells: HCell[]): Col[] =>
    cells
      .filter((c): c is HCell & { role: Role } => !!c.role)
      .map(c => ({ role: c.role, x0: c.x0, x1: c.x1, cx: (c.x0 + c.x1) / 2 }))
      .sort((p, q) => p.x0 - q.x0)

  if (evalHeader(cellsA)) {
    if (bOk) {
      const m = mergeStacked(cellsA, B.words, charW)
      if (m.successes > 0 && evalHeader(m.cells)) return { cols: toCols(m.cells), consumed: 2 }
    }
    return { cols: toCols(cellsA), consumed: 1 }
  }
  if (bOk && cellsA.some(c => c.role)) {
    const m = mergeStacked(cellsA, B.words, charW)
    if (m.successes > 0 && evalHeader(m.cells)) return { cols: toCols(m.cells), consumed: 2 }
  }
  return null
}

// ── Row classification helpers ───────────────────────────────────────────────

const NOISE_PATTERNS: RegExp[] = [
  /\bgstin\b/i,
  /\bfssai\b/i,
  /\b(?:pan|cin|tan)\s*(?:no\.?)?\s*[:#-]/i,
  /\border\s*(?:id|no\.?|number)\b/i,
  /\binvoice\s*(?:no|number|date|id|#)/i,
  /\b(?:phone|mobile|mob|tel|ph)\.?\s*(?:no\.?)?\s*[:#-]\s*\+?\d/i,
  /\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/,
  /\bplace of supply\b/i,
  /\b(?:sold|billed|bill|ship|shipped)\s*(?:by|to)\b/i,
  /\b(?:customer|cashier|operator)\s*(?:name|no|id)?\s*[:#-]/i,
  /\bterms\s*(?:&|and)\s*conditions\b/i,
  /\bdeclaration\b/i,
  /\bauthori[sz]ed\s*signator/i,
  /\bthank\s*you\b/i,
  /\bvisit\s*again\b/i,
  /\bpage\s*\d+\s*(?:of|\/)\s*\d+/i,
  /\bwww\./i,
  /\S+@\S+\.\S+/,
  /\bpin\s*code\b|\bpincode\b/i,
  /\bstate\s*(?:name|code)\b/i,
  /\b(?:date|time)\s*[:\-]\s*\d/i,
  /\breverse\s*charge\b/i,
  /\bstore\s*(?:no|id|code)\b/i,
  /^(?:cash|change|balance|tendered|paid|payment|upi|card|paytm|gpay|phonepe|visa|mastercard|cod|amount\s*(?:paid|received))\b/i,
  /^(?:hsn|batch|exp|expiry|mfg|ean|barcode|sku)\b\s*[:#-]/i,
  /^tax\s*invoice$/i,
  /\bbill\s*of\s*supply\b/i,
]

const isNoiseLine = (text: string) => NOISE_PATTERNS.some(re => re.test(text.trim()))

const TOTAL_VOCAB = new Set([
  'sub', 'subtotal', 'grand', 'total', 'net', 'qty', 'quantity', 'amount', 'amt', 'items', 'item', 'payable',
  'invoice', 'value', 'bill', 'rs', 'inr', 'in', 'words', 'only', 'of', 'tax', 'taxable', 'mrp', 'and', 'cgst',
  'sgst', 'igst', 'gst', 'due',
])

function isTotalsLine(text: string): boolean {
  const lower = text.toLowerCase()
  if (!/\b(?:sub\s*total|subtotal|grand\s*total|total|net\s*(?:amount|payable|total)|amount\s*(?:payable|due)|bill\s*(?:total|amount))\b/.test(lower)) {
    return false
  }
  const words = lower.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
  return words.every(w => TOTAL_VOCAB.has(w) || w.length <= 1)
}

const END_MARKERS =
  /^(?:amount\s+in\s+words|tax\s+summary|hsn\s*\/?\s*sac\s+summary|terms\b|declaration|authori[sz]ed|thank\s+you|e\.?\s*&\s*o\.?\s*e|this\s+is\s+a\s+computer)/i

const CHARGE_RULES: { re: RegExp; kind: ChargeKind }[] = [
  { kind: 'discount', re: /^(?:total\s+)?(?:discounts?|savings?|coupon(?:\s*(?:discount|applied))?|promo(?:\s*code)?(?:\s*discount)?|cashback|you\s+saved|offer\s*discount|instant\s*discount)\b/i },
  { kind: 'rounding', re: /^(?:round(?:ing)?\s*off|rnd\.?\s*off|rounded?\s*(?:off|up|down))\b/i },
  { kind: 'tax', re: /^(?:c\.?\s?gst|s\.?\s?gst|i\.?\s?gst|utgst|gst|cess|vat|service\s*tax|tax(?:es)?)\b/i },
  { kind: 'charge', re: /\b(?:delivery|handling|packaging|packing|shipping|platform|convenience|service|small\s*cart|smart\s*cart|surge|rain|late\s*night|peak|carry\s*bag|processing|surcharge|other)\b.*\b(?:fees?|charges?|cost|surcharge)\b/i },
  { kind: 'charge', re: /^(?:delivery|shipping|handling)(?:\s+and\s+\w+)?$/i },
  { kind: 'charge', re: /^(?:delivery\s*partner\s*)?tip\b|^donation\b/i },
]

function classifyCharge(label: string): ChargeKind | null {
  const l = label.replace(/^\s*\d{1,3}\s+(?=[A-Za-z])/, '').trim()
  if (!l) return null
  for (const rule of CHARGE_RULES) if (rule.re.test(l)) return rule.kind
  return null
}

// ── Row analysis ─────────────────────────────────────────────────────────────

type Ctx = { charW: number }

type RowInfo = {
  line: Line
  toks: Tok[]
  nameToks: Tok[]
  run: Tok[] // numeric run (num tokens only), left → right
  unit?: string
}

function analyzeRow(line: Line, ctx: Ctx): RowInfo {
  const toks = tokenize(line.words, ctx.charW)
  let end = toks.length
  while (end > 1 && toks[end - 1].kind === 'text' && /^[A-Za-z*]{1,2}$/.test(toks[end - 1].text) && toks[end - 2].kind === 'num') end--
  const t = toks.slice(0, end)

  let i = t.length
  while (i > 0 && ['num', 'unit', 'join'].includes(t[i - 1].kind)) i--
  const nameToks = t.slice(0, i)
  const rawRun = t.slice(i)
  let unit: string | undefined
  while (rawRun.length && rawRun[0].kind !== 'num') {
    const x = rawRun.shift()!
    if (x.kind === 'unit') unit = unit ?? x.unit
  }
  const run = rawRun.filter(x => x.kind === 'num')
  for (const x of rawRun) if (x.kind === 'unit') unit = unit ?? x.unit
  return { line, toks: t, nameToks, run, unit }
}

const tokText = (toks: Tok[]) => toks.map(t => t.text).join(' ').replace(/\s+/g, ' ').trim()

// Monotonic assignment of numeric tokens to header columns (DP, order preserving).
function assignToColumns(run: Tok[], cols: Col[], charW: number): (number | -1)[] {
  const n = run.length
  const m = cols.length
  const skipTok = 4 * charW
  const skipCol = 0.25 * charW
  const cost = (t: Tok, c: Col) => {
    const num = t.num!
    if (num.pct && c.role !== 'tax' && c.role !== 'disc') return 1e6
    if (isCode(num) && c.role !== 'hsn') return 1e6
    return Math.min(Math.abs(t.x1 - c.x1), Math.abs(t.x0 - c.x0), Math.abs(t.cx - c.cx))
  }
  const f: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(Infinity))
  const back: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  f[0][0] = 0
  for (let j = 1; j <= m; j++) {
    f[0][j] = f[0][j - 1] + skipCol
    back[0][j] = 2
  }
  for (let i = 1; i <= n; i++) {
    f[i][0] = f[i - 1][0] + skipTok
    back[i][0] = 1
    for (let j = 1; j <= m; j++) {
      const a = f[i - 1][j - 1] + cost(run[i - 1], cols[j - 1])
      const b = f[i - 1][j] + skipTok
      const c = f[i][j - 1] + skipCol
      if (a <= b && a <= c) {
        f[i][j] = a
        back[i][j] = 0
      } else if (b <= c) {
        f[i][j] = b
        back[i][j] = 1
      } else {
        f[i][j] = c
        back[i][j] = 2
      }
    }
  }
  const res: number[] = new Array(n).fill(-1)
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const b = back[i][j]
    if (i > 0 && j > 0 && b === 0) {
      res[i - 1] = j - 1
      i--
      j--
    } else if (i > 0 && (b === 1 || j === 0)) {
      i--
    } else {
      j--
    }
  }
  return res
}

type Derived = {
  qty: number | null
  price: number
  unit?: string
  flags: ReviewFlags
  leftoverToName: Tok[]
}

function findQtyRate(vals: Tok[], a: number): { q: Tok; r: Tok }[] {
  const out: { q: Tok; r: Tok }[] = []
  for (let i = 0; i < vals.length; i++) {
    for (let j = 0; j < vals.length; j++) {
      if (i === j) continue
      const q = vals[i].num!
      const r = vals[j].num!
      if (!isQtyLike(q) || r.value <= 0 || r.pct || isCode(r)) continue
      if (Math.abs(q.value * r.value - a) <= tol(a)) out.push({ q: vals[i], r: vals[j] })
    }
  }
  return out
}

// Used when there is no usable column layout. Everything is validated with arithmetic.
function deriveWithoutColumns(run: Tok[], rowUnit?: string): Derived | null {
  const usable = run.filter(t => !t.num!.pct && !isCode(t.num!))
  if (!usable.length) return null
  const amountTok = usable[usable.length - 1]
  const a = amountTok.num!.value
  const before = usable.slice(0, -1)
  const flags: ReviewFlags = {}
  const leftover: Tok[] = []
  let qty: number | null = null
  let unit = amountTok.unit ?? rowUnit

  if (before.length === 0) {
    flags.quantity = 'Quantity is not printed on this line'
    return { qty: null, price: a, unit, flags, leftoverToName: leftover }
  }

  const pairs = findQtyRate(before, a)
  if (pairs.length) {
    pairs.sort((p, q) => {
      const sp = (before.indexOf(p.q) < before.indexOf(p.r) ? 0 : 2) + (p.q.num!.decimals > 0 ? 1 : 0) + (p.r.num!.value === 1 ? 3 : 0)
      const sq = (before.indexOf(q.q) < before.indexOf(q.r) ? 0 : 2) + (q.q.num!.decimals > 0 ? 1 : 0) + (q.r.num!.value === 1 ? 3 : 0)
      return sp - sq
    })
    const ordered = pairs.filter(p => before.indexOf(p.q) < before.indexOf(p.r))
    const pool = ordered.length ? ordered : pairs
    const best = pool[0]
    qty = best.q.num!.value
    unit = best.q.unit ?? unit
    if (new Set(pool.map(p => p.q.num!.value)).size > 1 && best.q.num!.value !== 1) {
      flags.quantity = 'More than one quantity fits the printed numbers — please verify'
    }
    const used = new Set<Tok>([best.q, best.r])
    const firstUsed = Math.min(before.indexOf(best.q), before.indexOf(best.r))
    before.forEach((t, idx) => {
      if (!used.has(t) && idx < firstUsed) leftover.push(t)
    })
    return { qty, price: a, unit, flags, leftoverToName: leftover }
  }

  if (before.length === 1) {
    const x = before[0]
    const n = x.num!
    if (n.mult || n.decimals === 3 || (n.decimals === 0 && n.value < 100 && !x.unit)) {
      qty = n.value
      unit = x.unit ?? unit
    } else if (x.unit && /^(pcs?|nos?|each|ea|units?|packs?|pkts?|box|btl|bottles?)\.?$/i.test(x.unit)) {
      qty = n.value
      unit = x.unit
    } else if (n.decimals >= 1 && n.decimals <= 2 && n.value > 0) {
      const d = a / n.value
      if (nearInt(d) && d >= 1 && d <= 1000) qty = Math.round(d)
      else flags.quantity = 'Quantity could not be confirmed from the printed rate and amount'
    } else if (x.unit) {
      qty = n.value
      unit = x.unit
      flags.quantity = 'Number next to the unit could be a pack size or a quantity — please verify'
    } else {
      leftover.push(x) // large integer: treat as part of the product name
      flags.quantity = 'Quantity is not printed on this line'
    }
    return { qty, price: a, unit, flags, leftoverToName: leftover }
  }

  flags.quantity = 'Quantity does not match the printed rate and amount — please verify'
  flags.price = 'Price columns could not be matched reliably — please verify'
  const q = before.find(t => isQtyLike(t.num!))
  return { qty: q ? q.num!.value : null, price: a, unit, flags, leftoverToName: leftover }
}

type ColumnCtx = { cols: Col[]; hasQtyCol: boolean; hasAdjCols: boolean; hasAmountCol: boolean; hasRateCol: boolean }

function deriveWithColumns(info: RowInfo, cc: ColumnCtx, ctx: Ctx): { derived: Derived; assigned: Map<Role, Tok>; leftover: Tok[] } {
  const numCols = cc.cols.filter(c => c.role !== 'name' && c.role !== 'sno' && c.role !== 'uom')
  const assign = assignToColumns(info.run, numCols, ctx.charW)
  const byRole = new Map<Role, Tok>()
  const used = new Set<Tok>()
  info.run.forEach((tok, idx) => {
    if (assign[idx] < 0) return
    const role = numCols[assign[idx]].role
    const existing = byRole.get(role)
    // for repeated roles (e.g. two "amount" columns) the rightmost one wins
    if (!existing || tok.x0 > existing.x0) byRole.set(role, tok)
    used.add(tok)
  })
  // Unassigned numeric tokens that sit left of every assigned token belong to the product name
  const firstAssignedIdx = info.run.findIndex((_t, i) => assign[i] >= 0)
  const leftover = firstAssignedIdx < 0 ? [] : info.run.filter((_t, i) => assign[i] < 0 && i < firstAssignedIdx)

  // Safeguard: when the header has an amount column and it is the rightmost column, the last
  // numeric token on the row is that amount (extra sub-columns such as CGST/SGST rate+amt can
  // otherwise push the DP assignment off by one).
  const rightmost = numCols[numCols.length - 1]
  if (rightmost && rightmost.role === 'amount' && info.run.length) {
    const lastTok = info.run[info.run.length - 1]
    const cur = byRole.get('amount')
    if (!lastTok.num!.pct && !isCode(lastTok.num!) && (!cur || cur !== lastTok)) {
      const dist = Math.min(Math.abs(lastTok.x1 - rightmost.x1), Math.abs(lastTok.x0 - rightmost.x0), Math.abs(lastTok.cx - rightmost.cx))
      if (dist <= 8 * ctx.charW) byRole.set('amount', lastTok)
    }
  }
  const amountTok = byRole.get('amount') ?? (!cc.hasAmountCol ? byRole.get('rate') : undefined)
  if (!amountTok) {
    const fb = deriveWithoutColumns(info.run, info.unit)
    return { derived: fb ?? { qty: null, price: NaN, flags: {}, leftoverToName: [] }, assigned: byRole, leftover: [] }
  }

  const a = amountTok.num!.value
  const flags: ReviewFlags = {}
  const qtyTok = byRole.get('qty')
  const rateTok = byRole.get('rate')
  let qty: number | null = qtyTok ? qtyTok.num!.value : null
  const unit = qtyTok?.unit ?? info.unit

  if (qty !== null) {
    if (!(qty > 0)) flags.quantity = 'Quantity is zero or negative — please verify'
    else if (qty > 10000 || qtyTok!.num!.decimals > 3) flags.quantity = 'Quantity looks unusual — please verify'
  }

  const rateIsSeparate = cc.hasAmountCol && !!rateTok
  if (qty !== null && rateIsSeparate && !cc.hasAdjCols && qty > 0) {
    const r = rateTok!.num!.value
    if (Math.abs(qty * r - a) > tol(a)) {
      const others = info.run.filter(t => t !== amountTok && !t.num!.pct && !isCode(t.num!))
      const alts = findQtyRate(others, a)
      const distinctQ = new Set(alts.map(p => p.q.num!.value))
      if (distinctQ.size === 1) {
        qty = [...distinctQ][0]
      } else {
        flags.quantity = flags.quantity ?? 'Qty × rate does not equal the amount — please verify'
        flags.price = 'Qty × rate does not equal the amount — please verify'
      }
    }
  } else if (qty === null) {
    if (rateTok && rateIsSeparate && rateTok.num!.value > 0) {
      const d = a / rateTok.num!.value
      if (nearInt(d) && d >= 1 && d <= 1000) qty = Math.round(d)
    }
    if (qty === null) {
      flags.quantity = cc.hasQtyCol
        ? 'Quantity cell is empty or unreadable — please verify'
        : 'This invoice has no quantity column — please verify'
    }
  }

  if (!cc.hasAmountCol && cc.hasRateCol && qty !== null && qty > 1) {
    flags.price = 'Invoice shows one price column — confirm whether it is per unit or the line total'
  }
  if (a < 0) flags.price = 'Negative amount — please verify'

  return { derived: { qty, price: a, unit, flags, leftoverToName: [] }, assigned: byRole, leftover }
}

// ── Document parser ──────────────────────────────────────────────────────────

type RowKind = 'item' | 'nums' | 'text' | 'break'
type Row = {
  kind: RowKind
  line?: Line
  nameToks: Tok[]
  derived?: Derived
  confMin: number
  serialInt?: number
  ambiguousName?: boolean
}

function cleanName(raw: string): string {
  return raw
    .replace(/\b\d{8,}\b/g, ' ')
    .replace(/[|¦]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;,.\-–—_=*#~]+|[\s:;,\-–—_=*#~]+$/g, '')
    .trim()
}

function parseLines(allLines: Line[], charW: number): ParsedReceiptResult {
  const ctx: Ctx = { charW }
  const lines = allLines
  const rows: Row[] = []
  const charges: ExtraChargeItem[] = []
  const seenCharges = new Set<string>()

  // 1) is there a table header anywhere?
  let headerAt = -1
  for (let i = 0; i < lines.length; i++) {
    if (tryHeader(lines, i, charW)) {
      headerAt = i
      break
    }
  }
  const headerMode = headerAt >= 0
  let cc: ColumnCtx | null = null
  let state: 'none' | 'active' | 'ended' = 'none'

  const pushCharge = (info: RowInfo, kind: ChargeKind, assignedAmount?: Tok) => {
    const candidates = info.run.filter(t => !t.num!.pct && !isCode(t.num!))
    const amountTok = assignedAmount ?? candidates[candidates.length - 1]
    if (!amountTok) return
    let amount = amountTok.num!.value
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1000000) return
    if (kind === 'discount') amount = -Math.abs(amount)
    else if (kind !== 'rounding') amount = Math.abs(amount)
    const pctText = kind === 'tax' ? info.run.filter(t => t.num!.pct).map(t => t.text).join(' ') : ''
    const printed = cleanName(`${tokText(info.nameToks)} ${pctText}`)
    const finalLabel = printed.length >= 3 && printed.length <= 60 ? printed.replace(/^\d{1,3}\s+(?=[A-Za-z])/, '') : kind === 'tax' ? 'Tax / GST' : kind === 'discount' ? 'Savings / Discount' : kind === 'rounding' ? 'Round Off' : 'Additional charge'
    const key = `${finalLabel.toLowerCase()}|${amount.toFixed(2)}`
    if (seenCharges.has(key)) return
    seenCharges.add(key)
    charges.push({ id: nextId(), label: finalLabel, amount: amount.toFixed(2), included: false, kind })
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (headerMode && i >= headerAt) {
      const h = tryHeader(lines, i, charW)
      if (h) {
        const roles = h.cols.map(c => c.role)
        cc = {
          cols: h.cols,
          hasQtyCol: roles.includes('qty'),
          hasAdjCols: roles.some(r => r === 'tax' || r === 'disc' || r === 'taxable'),
          hasAmountCol: roles.includes('amount'),
          hasRateCol: roles.includes('rate'),
        }
        state = 'active'
        rows.push({ kind: 'break', nameToks: [], confMin: 100 })
        i += h.consumed - 1
        continue
      }
    }

    const text = line.text
    const info = analyzeRow(line, ctx)
    const label = tokText(info.nameToks)

    // additional charges / adjustments (checked first, never mixed with products)
    const kind = classifyCharge(label)
    if (kind && info.run.length) {
      let assigned: Tok | undefined
      if (cc && state === 'active') {
        const d = deriveWithColumns(info, cc, ctx)
        assigned = d.assigned.get('amount')
      }
      pushCharge(info, kind, assigned)
      continue
    }
    if (kind) continue

    if (END_MARKERS.test(text.trim()) || isTotalsLine(text)) {
      if (state === 'active') {
        rows.push({ kind: 'break', nameToks: [], confMin: 100 })
        state = 'ended'
      }
      continue
    }
    if (isNoiseLine(text)) continue

    if (headerMode) {
      if (state !== 'active' || !cc) continue
      const hasLetters = /[A-Za-z]{2,}/.test(tokText(info.nameToks))
      if (!info.run.length) {
        if (hasLetters && !/^[\d\s.,]+$/.test(label)) {
          rows.push({ kind: 'text', line, nameToks: info.nameToks, confMin: Math.min(...info.nameToks.map(t => t.conf), 100) })
        }
        continue
      }
      const { derived, assigned, leftover } = deriveWithColumns(info, cc, ctx)
      if (!Number.isFinite(derived.price)) continue

      // serial number / leading tokens
      let nameToks = [...info.nameToks]
      if (nameToks.length && nameToks[0].kind === 'num' && nameToks[0].num!.decimals === 0 && nameToks[0].num!.value <= 999) {
        const snoCol = cc.cols.find(c => c.role === 'sno')
        const nameCol = cc.cols.find(c => c.role === 'name')
        const first = nameToks[0]
        const looksSerial = snoCol
          ? Math.min(Math.abs(first.x0 - snoCol.x0), Math.abs(first.x1 - snoCol.x1), Math.abs(first.cx - snoCol.cx)) <= 3 * charW
          : !!nameCol && first.x1 <= nameCol.x0 + charW
        if (looksSerial && nameToks.length > 1) nameToks = nameToks.slice(1)
      }
      nameToks = [...nameToks, ...leftover, ...derived.leftoverToName].sort((a, b) => a.x0 - b.x0)

      const confs = [assigned.get('amount')?.conf, assigned.get('qty')?.conf].filter((c): c is number => typeof c === 'number')
      const nameHas = /[A-Za-z]{2,}/.test(tokText(nameToks))
      if (!nameHas && info.run.length < 2 && derived.price === 0) continue
      rows.push({
        kind: nameHas ? 'item' : 'nums',
        line,
        nameToks,
        derived,
        confMin: confs.length ? Math.min(...confs) : 100,
      })
    } else {
      // No table header on this document: arithmetic-driven extraction
      const hasLetters = /[A-Za-z]{3,}/.test(label)
      if (!info.run.length) {
        if (hasLetters) rows.push({ kind: 'text', line, nameToks: info.nameToks, confMin: Math.min(...info.nameToks.map(t => t.conf), 100) })
        continue
      }
      const last = info.run.filter(t => !t.num!.pct && !isCode(t.num!)).pop()
      if (!last || last.num!.decimals < 1 || last.num!.decimals > 2 || last.num!.value <= 0) continue
      if (!hasLetters && info.run.length < 2) continue
      const d = deriveWithoutColumns(info.run, info.unit)
      if (!d) continue
      let nameToks = [...info.nameToks]
      let serialInt: number | undefined
      if (nameToks.length > 1 && nameToks[0].kind === 'num' && nameToks[0].num!.decimals === 0 && nameToks[0].num!.value <= 999) {
        serialInt = nameToks[0].num!.value
      }
      nameToks = [...nameToks, ...d.leftoverToName].sort((a, b) => a.x0 - b.x0)
      rows.push({
        kind: hasLetters || nameToks.length ? 'item' : 'nums',
        line,
        nameToks,
        derived: d,
        confMin: last.conf,
        serialInt,
      })
    }
  }

  // Serial numbers in header-less receipts: only strip when they form a 1,2,3… sequence
  if (!headerMode) {
    const withSerial = rows.filter(r => r.kind === 'item' && r.serialInt !== undefined)
    const itemRows = rows.filter(r => r.kind === 'item')
    let seq = withSerial.length >= 2 && withSerial.length >= 0.6 * itemRows.length
    if (seq) {
      const vals = withSerial.map(r => r.serialInt!)
      for (let k = 1; k < vals.length; k++) if (vals[k] <= vals[k - 1]) seq = false
    }
    for (const r of withSerial) {
      if (seq) {
        r.nameToks = r.nameToks.slice(1)
      } else if (r.derived && r.derived.qty === null && /[A-Za-z]{2,}/.test(tokText(r.nameToks.slice(1)))) {
        const lead = r.nameToks[0]
        r.derived.qty = lead.num!.value
        r.derived.flags.quantity = 'Quantity was taken from the number before the product name — please verify'
        r.nameToks = r.nameToks.slice(1)
      }
    }
  }

  // 2) attach wrapped / separate name lines to the right numeric row
  const pairs = new Map<Row, Row[]>()
  const segments: Row[][] = []
  let seg: Row[] = []
  for (const r of rows) {
    if (r.kind === 'break') {
      if (seg.length) segments.push(seg)
      seg = []
    } else seg.push(r)
  }
  if (seg.length) segments.push(seg)

  for (const s of segments) {
    s.forEach(row => {
      if (row.kind === 'item' || row.kind === 'nums') pairs.set(row, [])
    })
    s.forEach((row, idx) => {
      if (row.kind !== 'text') return
      let prev: Row | undefined
      let next: Row | undefined
      for (let k = idx - 1; k >= 0; k--) if (s[k].kind !== 'text') { prev = s[k]; break }
      for (let k = idx + 1; k < s.length; k++) if (s[k].kind !== 'text') { next = s[k]; break }
      const lh = row.line!.h
      const gp = prev ? row.line!.cy - prev.line!.cy : Infinity
      const gn = next ? next.line!.cy - row.line!.cy : Infinity
      const sp = prev ? gp * (prev.kind === 'nums' && !prev.nameToks.length ? 0.5 : 1) : Infinity
      const sn = next ? gn * (next.kind === 'nums' && !next.nameToks.length ? 0.5 : 1) : Infinity
      // header-less documents: only attach to a previous item (indented / wrapped), never to a following one
      let target: Row | undefined
      let ambiguous = false
      if (!headerMode) {
        const prevOk = prev && prev.kind === 'item' && gp <= 1.9 * lh && row.line!.words[0].x0 >= prev.line!.words[0].x0 - 2
        const nextNums = next && next.kind === 'nums' && gn <= 1.9 * lh
        target = nextNums ? next : prevOk ? prev : undefined
      } else {
        if (Math.min(sp, sn) > 3.2 * lh) return
        if (Math.abs(sp - sn) <= 0.15 * lh && prev && next) {
          target = prev
          ambiguous = true
        } else target = sp <= sn ? prev : next
      }
      if (target && pairs.has(target)) {
        pairs.get(target)!.push(row)
        if (ambiguous) target.ambiguousName = true
      }
    })
  }

  const items: ReceiptItem[] = []
  for (const [row, extras] of pairs) {
    const d = row.derived!
    const all = [row, ...extras].sort((a, b) => a.line!.cy - b.line!.cy)
    const joined = cleanName(all.map(r => tokText(r.nameToks)).join(' '))
    const flags: ReviewFlags = { ...d.flags }

    if (!/[A-Za-z]{2,}/.test(joined)) flags.name = 'Product name could not be read — please type it'
    else if (row.ambiguousName) flags.name = 'A line between two products was merged into this name — please verify'
    const nameConfs = all.flatMap(r => r.nameToks.map(t => t.conf))
    if (!flags.name && nameConfs.length && nameConfs.reduce((s, c) => s + c, 0) / nameConfs.length < 60) {
      flags.name = 'Low scan confidence on this name — please verify'
    }
    if (!flags.price && row.confMin < 65) flags.price = 'Low scan confidence on the price — please verify'
    if (!flags.price && d.price === 0) flags.price = 'Price is zero — please verify'
    if (!flags.price && (d.price > 1000000)) flags.price = 'Price looks unusually large — please verify'
    const rawNums = row.line!.words.map(w => parseNumberToken(w.text.trim())).filter((n): n is Num => !!n)
    if (!flags.price && rawNums.some(n => n.repaired)) flags.price = 'A digit was auto-corrected during scanning — please verify'

    const qtyStr = d.qty === null ? '1' : String(roundTo(d.qty, 3))
    items.push({
      id: nextId(),
      name: joined,
      quantity: qtyStr,
      price: roundTo(d.price, 2).toFixed(2),
      unit: mapUnit(d.unit),
      review: Object.keys(flags).length ? flags : undefined,
    })
  }

  const confs = lines.flatMap(l => l.words.map(w => w.conf))
  return {
    items,
    charges,
    headerFound: headerMode,
    avgConf: confs.length ? confs.reduce((s, c) => s + c, 0) / confs.length : 0,
  }
}

function medianCharWidth(words: Word[]): number {
  const widths = words.filter(w => w.text.length >= 3).map(w => (w.x1 - w.x0) / w.text.length)
  return median(widths) || 7
}

function parseWordPages(pages: Word[][]): ParsedReceiptResult {
  const all = pages.flat()
  const charW = medianCharWidth(all)
  const lines: Line[] = []
  pages.forEach((p, idx) => {
    const built = buildLines(p, idx)
    // keep pages strictly ordered in y so cross-page gaps are never mistaken for wrapped lines
    const offset = idx * 1e6
    built.forEach(l => lines.push({ ...l, cy: l.cy + offset }))
  })
  return parseLines(lines, charW)
}

// Plain text (e.g. .txt) → synthetic positioned words, so it goes through the same parser
function wordsFromText(text: string): Word[] {
  const words: Word[] = []
  text.split(/\r?\n/).forEach((ln, row) => {
    const re = /\S+/g
    let m: RegExpExecArray | null
    while ((m = re.exec(ln))) {
      words.push({ text: m[0], x0: m.index * 7, x1: (m.index + m[0].length) * 7, y0: row * 20, y1: row * 20 + 14, conf: 100, lineKey: `t${row}` })
    }
  })
  return words
}

function scoreParsed(p: ParsedReceiptResult): number {
  const flagged = p.items.filter(i => i.review && Object.keys(i.review).length).length
  return p.items.length * 10 + (p.headerFound && p.items.length ? 15 : 0) + p.charges.length * 2 + p.avgConf / 10 - flagged * 3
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

// ─────────────────────────────────────────────────────────────────────────────
// Scanning pipeline: file / camera capture → positioned words → shared parser
// ─────────────────────────────────────────────────────────────────────────────

type OcrWorker = Awaited<ReturnType<typeof createWorker>>

let sharedOcrWorkerPromise: Promise<OcrWorker> | null = null

async function getOcrWorker() {
  if (!sharedOcrWorkerPromise) {
    sharedOcrWorkerPromise = (async () => {
      const worker = await createWorker('eng')
      await worker.setParameters({
        preserve_interword_spaces: '1',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      })
      return worker
    })().catch(err => {
      sharedOcrWorkerPromise = null
      throw err
    })
  }
  return sharedOcrWorkerPromise
}

// tesseract.js v5 returns words/lines by default; v6 needs `blocks: true`. Support both.
let ocrLayoutMode: 'plain' | 'blocks' | null = null

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function wordsFromOcrData(data: any): Word[] {
  const out: Word[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pushLine = (ln: any, key: string) => {
    for (const w of ln?.words ?? []) {
      const text = String(w?.text ?? '').trim()
      if (!text || !w.bbox) continue
      out.push({
        text,
        x0: w.bbox.x0,
        x1: w.bbox.x1,
        y0: w.bbox.y0,
        y1: w.bbox.y1,
        conf: typeof w.confidence === 'number' ? w.confidence : 80,
        lineKey: key,
      })
    }
  }
  if (Array.isArray(data?.lines) && data.lines.length) {
    data.lines.forEach((ln: unknown, i: number) => pushLine(ln, `l${i}`))
  } else if (Array.isArray(data?.blocks)) {
    let i = 0
    for (const block of data.blocks)
      for (const para of block?.paragraphs ?? [])
        for (const ln of para?.lines ?? []) pushLine(ln, `l${i++}`)
  } else if (Array.isArray(data?.words)) {
    for (const w of data.words) {
      const text = String(w?.text ?? '').trim()
      if (!text || !w.bbox) continue
      out.push({ text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, conf: typeof w.confidence === 'number' ? w.confidence : 80 })
    }
  }
  return out
}

async function recognizeWords(worker: OcrWorker, canvas: HTMLCanvasElement): Promise<Word[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = worker as any
  if (ocrLayoutMode !== 'blocks') {
    const res = await w.recognize(canvas)
    const words = wordsFromOcrData(res?.data)
    if (words.length) {
      ocrLayoutMode = 'plain'
      return words
    }
    if (ocrLayoutMode === 'plain') return wordsFromText(res?.data?.text || '')
  }
  const res = await w.recognize(canvas, {}, { blocks: true })
  const words = wordsFromOcrData(res?.data)
  if (words.length) ocrLayoutMode = 'blocks'
  return words.length ? words : wordsFromText(res?.data?.text || '')
}

function rotateCanvas(
  sourceCanvas: HTMLCanvasElement,
  angleDeg: 0 | 90 | 180 | 270
): HTMLCanvasElement {
  if (angleDeg === 0) return sourceCanvas

  const swapDims = angleDeg === 90 || angleDeg === 270
  const out = document.createElement('canvas')
  out.width = swapDims ? sourceCanvas.height : sourceCanvas.width
  out.height = swapDims ? sourceCanvas.width : sourceCanvas.height

  const ctx = out.getContext('2d')
  if (!ctx) return sourceCanvas

  ctx.save()
  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate((angleDeg * Math.PI) / 180)
  ctx.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2)
  ctx.restore()
  return out
}

// Grayscale + shadow/uneven-lighting removal + contrast stretch (no ctx.filter, so it
// behaves the same in every browser). Keeps resolution high: small print needs it.
function preprocessForOcr(source: HTMLCanvasElement): HTMLCanvasElement {
  const longSide = Math.max(source.width, source.height)
  let scale = 1
  if (longSide > 3400) scale = 3400 / longSide
  else if (longSide < 1800) scale = Math.min(2, 1800 / longSide)
  const w = Math.max(1, Math.round(source.width * scale))
  const h = Math.max(1, Math.round(source.height * scale))

  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const ctx = out.getContext('2d', { willReadFrequently: true })
  if (!ctx) return source
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, w, h)

  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  const gray = new Float32Array(w * h)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]
  }

  // local background estimate (block mean → box blur → bilinear sampling)
  const ds = 16
  const sw = Math.ceil(w / ds)
  const sh = Math.ceil(h / ds)
  const sum = new Float32Array(sw * sh)
  const cnt = new Float32Array(sw * sh)
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / ds) * sw
    for (let x = 0; x < w; x++) {
      const k = row + Math.floor(x / ds)
      sum[k] += gray[y * w + x]
      cnt[k]++
    }
  }
  const small = new Float32Array(sw * sh)
  for (let k = 0; k < small.length; k++) small[k] = sum[k] / Math.max(cnt[k], 1)
  const blurred = new Float32Array(sw * sh)
  const r = 3
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let s = 0
      let c = 0
      for (let yy = Math.max(0, y - r); yy <= Math.min(sh - 1, y + r); yy++) {
        for (let xx = Math.max(0, x - r); xx <= Math.min(sw - 1, x + r); xx++) {
          s += small[yy * sw + xx]
          c++
        }
      }
      blurred[y * sw + x] = s / c
    }
  }
  const bgAt = (x: number, y: number) => {
    const fx = Math.min(Math.max(x / ds - 0.5, 0), sw - 1)
    const fy = Math.min(Math.max(y / ds - 0.5, 0), sh - 1)
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = Math.min(x0 + 1, sw - 1)
    const y1 = Math.min(y0 + 1, sh - 1)
    const tx = fx - x0
    const ty = fy - y0
    const top = blurred[y0 * sw + x0] * (1 - tx) + blurred[y0 * sw + x1] * tx
    const bottom = blurred[y1 * sw + x0] * (1 - tx) + blurred[y1 * sw + x1] * tx
    return top * (1 - ty) + bottom * ty
  }

  const hist = new Uint32Array(256)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bg = Math.max(bgAt(x, y) * 1.1, 1)
      const v = Math.min(255, (gray[y * w + x] / bg) * 255)
      gray[y * w + x] = v
      hist[Math.round(v)]++
    }
  }
  const total = w * h
  let acc = 0
  let lo = 0
  let hi = 255
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= total * 0.01) { lo = v; break }
  }
  acc = 0
  for (let v = 255; v >= 0; v--) {
    acc += hist[v]
    if (acc >= total * 0.2) { hi = v; break }
  }
  if (hi - lo < 40) { lo = 0; hi = 255 }
  const span = hi - lo
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const v = Math.max(0, Math.min(255, ((gray[i] - lo) / span) * 255))
    d[p] = v
    d[p + 1] = v
    d[p + 2] = v
    d[p + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return out
}

async function renderImageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file)
  const maxDim = 4200
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))

  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('Could not prepare receipt image.')
  }

  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

type PdfDoc = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>

// Text layer of a digital invoice: exact words with exact positions (no OCR errors)
async function extractPdfPageWords(pdf: PdfDoc, pageNum: number): Promise<Word[]> {
  const page = await pdf.getPage(pageNum)
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const words: Word[] = []
  for (const item of content.items) {
    if (!('str' in item) || !('transform' in item) || !item.str.trim()) continue
    const tr = pdfjsLib.Util.transform(viewport.transform, item.transform)
    const height = Math.hypot(tr[2], tr[3]) || item.height || 10
    const width = (item.width || 0) * viewport.scale
    const str = item.str
    const re = /\S+/g
    let m: RegExpExecArray | null
    while ((m = re.exec(str))) {
      const x0 = tr[4] + (width * m.index) / str.length
      const x1 = tr[4] + (width * (m.index + m[0].length)) / str.length
      words.push({ text: m[0], x0, x1, y0: tr[5] - height, y1: tr[5], conf: 100 })
    }
  }
  return words
}

async function renderPdfPageToCanvas(pdf: PdfDoc, pageNum: number): Promise<HTMLCanvasElement | null> {
  const page = await pdf.getPage(pageNum)
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(2.5, 3400 / Math.max(base.width, base.height))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const context = canvas.getContext('2d')
  if (!context) return null
  await page.render({ canvas, canvasContext: context, viewport }).promise
  return canvas
}

// Tries the most likely orientation first and only rotates / changes page-segmentation
// when the first read does not produce a believable invoice table.
async function ocrBestWords(
  source: HTMLCanvasElement,
  label: string,
  onProgress: (message: string) => void
): Promise<Word[]> {
  const worker = await getOcrWorker()
  const prepared = preprocessForOcr(source)
  const landscape = prepared.width > prepared.height * 1.1
  const angles: (0 | 90 | 180 | 270)[] = landscape ? [270, 90, 0, 180] : [0, 270, 90, 180]

  let best = { words: [] as Word[], score: -Infinity, angle: 0 as 0 | 90 | 180 | 270 }

  const attempt = async (angle: 0 | 90 | 180 | 270, psm: string) => {
    onProgress(angle === 0 ? `${label}...` : `${label} (checking orientation ${angle}°)...`)
    await worker.setParameters({ tessedit_pageseg_mode: psm as never })
    const words = await recognizeWords(worker, rotateCanvas(prepared, angle))
    const parsed = parseWordPages([words])
    const score = scoreParsed(parsed)
    if (score > best.score) best = { words, score, angle }
    return parsed
  }

  for (const angle of angles) {
    const parsed = await attempt(angle, '6')
    if (parsed.items.length >= 1 && (parsed.headerFound || parsed.items.length >= 3)) break
  }
  if (best.score < 25) await attempt(best.angle, '4')
  await worker.setParameters({ tessedit_pageseg_mode: '6' as never })
  return best.words
}

// The ONE extraction entry point: uploads (image / PDF / text) and camera captures
// both arrive here as a File, so they always use identical logic.
async function extractReceiptFromFile(
  file: File,
  onProgress: (message: string) => void
): Promise<ParsedReceiptResult> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

  if (isPdf) {
    onProgress('Reading PDF invoice...')
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise
    const pageCount = Math.min(pdf.numPages, 10)

    const textPages: Word[][] = []
    for (let p = 1; p <= pageCount; p++) {
      try {
        textPages.push(await extractPdfPageWords(pdf, p))
      } catch {
        textPages.push([])
      }
    }

    let fromText: ParsedReceiptResult | null = null
    if (textPages.flat().length >= 15) {
      fromText = parseWordPages(textPages)
      if (fromText.items.length > 0 && (fromText.headerFound || fromText.items.length >= 2)) return fromText
    }

    // scanned PDF (no usable text layer) → OCR every page
    const ocrPages: Word[][] = []
    for (let p = 1; p <= pageCount; p++) {
      const canvas = await renderPdfPageToCanvas(pdf, p)
      if (!canvas) continue
      ocrPages.push(await ocrBestWords(canvas, `Scanning page ${p} of ${pageCount}`, onProgress))
    }
    const fromOcr = parseWordPages(ocrPages)
    return fromText && scoreParsed(fromText) >= scoreParsed(fromOcr) ? fromText : fromOcr
  }

  try {
    onProgress(file.type.startsWith('image/') ? 'Scanning receipt image...' : 'Reading uploaded file...')
    const canvas = await renderImageFileToCanvas(file)
    const words = await ocrBestWords(canvas, 'Scanning receipt image', onProgress)
    return parseWordPages([words])
  } catch (err) {
    if (file.type.startsWith('image/')) throw err
    const rawText = await file.text().catch(() => '')
    if (!rawText.trim()) throw err
    return parseWordPages([wordsFromText(rawText)])
  }
}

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

const flaggedClass = 'border-amber-400 ring-1 ring-amber-400'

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


function formatApiError(detail: unknown, fallback: string): string {
  if (detail == null) return fallback
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && 'msg' in item) {
          const loc = Array.isArray((item as { loc?: unknown }).loc)
            ? (item as { loc: unknown[] }).loc.filter((x) => x !== 'body').join('.')
            : ''
          const msg = String((item as { msg: unknown }).msg)
          return loc ? `${loc}: ${msg}` : msg
        }
        return JSON.stringify(item)
      })
      .join(' | ')
  }
  if (typeof detail === 'object') {
    try {
      return JSON.stringify(detail)
    } catch {
      return fallback
    }
  }
  return String(detail)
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
  const [extraCharges, setExtraCharges] = useState<ExtraChargeItem[]>([])
  const [receiptPlatform, setReceiptPlatform] = useState('')
  const [savingReceipt, setSavingReceipt] = useState(false)

  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [cameraLoading, setCameraLoading] = useState(false)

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

      // Ask for continuous autofocus where the device supports it (sharper small print)
      try {
        const track = stream.getVideoTracks()[0]
        await track.applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
        })
      } catch {
        // not supported on this device — ignore
      }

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
      canvas.toBlob(resolve, 'image/jpeg', 0.97)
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
    // Same entry point as file upload → identical extraction logic
    await scanReceipt(file)
  }

  const scanReceipt = async (file?: File) => {
    if (!file) return

    setError('')
    setOcrMessage('')
    setReceiptItems([])
    setExtraCharges([])
    setOcrLoading(true)

    try {
      const result = await extractReceiptFromFile(file, setOcrMessage)

      setReceiptItems(result.items)
      setExtraCharges(result.charges)

      if (result.items.length === 0 && result.charges.length === 0) {
        setOcrMessage(
          'Could not detect clear product rows automatically. Use "+ Add Row" below or enter the purchase manually.'
        )
      } else {
        const flagged = result.items.filter(i => i.review && Object.keys(i.review).length > 0).length
        setOcrMessage(
          `Found ${result.items.length} product row(s)${result.charges.length > 0 ? ` and ${result.charges.length} additional charge/adjustment row(s)` : ''}.` +
            (flagged > 0
              ? ` ${flagged} row(s) are highlighted because something was unclear — please correct them.`
              : '') +
            ' Review before saving.'
        )
      }
    } catch (err) {
      console.error('Receipt scan failed:', err)
      setError('Could not read this file. Please check the file or enter the purchase manually.')
    } finally {
      setOcrLoading(false)
    }
  }

  const updateReceiptItem = (
    id: number,
    field: 'name' | 'price' | 'quantity',
    value: string
  ) => {
    setReceiptItems(items =>
      items.map(item => {
        if (item.id !== id) return item
        // editing a field clears its "please verify" flag
        let review = item.review
        if (review && review[field]) {
          review = { ...review }
          delete review[field]
          if (Object.keys(review).length === 0) review = undefined
        }
        return { ...item, [field]: value, review }
      })
    )
  }

  const removeReceiptItem = (id: number) => {
    setReceiptItems(items => items.filter(item => item.id !== id))
  }

  const addManualReceiptRow = () => {
    setReceiptItems(current => [
      ...current,
      {
        id: nextId(),
        name: '',
        quantity: '1',
        price: '0.00',
      },
    ])
  }

  const updateExtraCharge = (
    id: number,
    field: 'label' | 'amount' | 'included',
    value: string | boolean
  ) => {
    setExtraCharges(current =>
      current.map(c => (c.id === id ? { ...c, [field]: value } : c))
    )
  }

  const removeExtraCharge = (id: number) => {
    setExtraCharges(current => current.filter(c => c.id !== id))
  }

  const addExtraChargeRow = () => {
    setExtraCharges(current => [
      ...current,
      {
        id: nextId(),
        label: 'Delivery and other charges',
        amount: '0.00',
        included: true,
        kind: 'charge',
      },
    ])
  }

  const saveReceiptItems = async () => {
    if (receiptItems.length === 0) {
      setError('There are no product items to save.')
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

    const unresolved = receiptItems.filter(i => i.review && Object.keys(i.review).length > 0).length
    if (
      unresolved > 0 &&
      !window.confirm(`${unresolved} highlighted row(s) have not been checked yet. Save anyway?`)
    ) {
      return
    }

    setSavingReceipt(true)
    setError('')

    try {
      const platform = receiptPlatform.trim() || 'Receipt'
      const purchaseDate = today()
      const items = receiptItems.map(item => {
        const quantity = Number(item.quantity)
        const totalPrice = Number(Number(item.price).toFixed(2))
        const unit =
          item.unit && units.includes(item.unit)
            ? item.unit
            : !Number.isInteger(quantity)
              ? 'Kg'
              : 'Pieces'
        // Derive unit price from total, then recompute total so backend qty * unit_price matches
        const unit_price = quantity > 0 ? Number((totalPrice / quantity).toFixed(2)) : 0
        const consistentTotal = Number((unit_price * quantity).toFixed(2))
        return {
          product_name: item.name.trim(),
          category: 'Other',
          quantity,
          unit,
          unit_price,
          total_price: consistentTotal,
        }
      })

      // Charges are only saved when the user ticks "Keep"; they are never merged into product prices.
      const selectedCharges = extraCharges.filter(
        c => c.included && c.label.trim() && Number.isFinite(Number(c.amount)) && Number(c.amount) !== 0
      )
      for (const charge of selectedCharges) {
        const amt = Number(Number(charge.amount).toFixed(2))
        items.push({
          product_name: charge.label.trim(),
          category: 'Other',
          quantity: 1,
          unit: 'Pieces',
          unit_price: amt,
          total_price: amt,
        })
      }

      const receiptFingerprint = `${platform.toLowerCase()}|${purchaseDate}|${items
        .map(item => `${item.product_name.toLowerCase()}:${item.quantity}:${item.total_price}`)
        .join('|')}`
      const receiptHash = receiptFingerprint
        .split('')
        .reduce((hash, character) => Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0, 2166136261)
        .toString(16)
      const externalOrderId = `receipt-${purchaseDate}-${receiptHash}`

      await api.post('/spending/import-order', {
        platform,
        external_order_id: externalOrderId,
        purchase_date: purchaseDate,
        items,
      })

      setReceiptItems([])
      setExtraCharges([])
      setReceiptPlatform('')
      setOcrMessage('Receipt items saved successfully. Re-importing the same receipt will be blocked as a duplicate.')
      await loadData()
    } catch (err: unknown) {
      const response = (err as { response?: { status?: number; data?: { detail?: unknown } } }).response
      if (response?.status === 409) {
        setError('This receipt or order has already been imported. No duplicate purchases were added.')
      } else {
        setError(
          formatApiError(
            response?.data?.detail,
            'The receipt could not be imported. Check the details and try again.'
          )
        )
      }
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
          type="button"
          onClick={openForm}
          className="flex items-center gap-2 rounded-xl bg-green-600 px-4 py-3 text-sm font-semibold text-white hover:bg-green-700"
        >
          <Plus size={18} /> Add Purchase
        </button>
      </div>

      {error ? (
        <div className="mb-5 flex items-center justify-between rounded-xl bg-red-50 p-4 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
          <span>{typeof error === 'string' ? error : formatApiError(error, 'Something went wrong.')}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
            <X size={17} />
          </button>
        </div>
      ) : null}

      <div className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard title="Total Spending" value={money(summary.total_spending)} icon={Wallet} />
        <SummaryCard title="Today's Spending" value={money(summary.today_spending)} icon={TrendingUp} />
        <SummaryCard title="Monthly Spending" value={money(summary.monthly_spending)} icon={Receipt} />
        <SummaryCard title="Purchase Count" value={String(summary.purchase_count)} icon={Receipt} />
      </div>

      <section id="receipt-import" className="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center gap-2">
          <ScanText size={21} className="text-green-600" />
          <div>
            <h3 className="font-bold">Scan a Shopping Receipt or Invoice</h3>
            <p className="text-xs text-slate-500">
              Take a photo with your camera or upload any image, PDF, or invoice file.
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
            <Upload size={18} /> Upload Receipt / PDF
          </button>

          <input
            ref={uploadInput}
            type="file"
            accept=".pdf,image/*,*/*"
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

            <p className="mt-3 text-xs text-slate-500">
              Lay the receipt flat, fill the frame, and avoid shadows or glare for the most accurate reading.
            </p>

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

        {(receiptItems.length > 0 || extraCharges.length > 0) && (
          <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-700">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold">Review Extracted Products</h4>
              <button
                type="button"
                onClick={addManualReceiptRow}
                className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <Plus size={14} /> Add Row
              </button>
            </div>

            <p className="mb-4 text-xs text-slate-500">
              Names, quantities and prices are shown as printed on the invoice (price = line total). Highlighted fields were unclear and are not guessed — please check them against the invoice.
            </p>

            <div className="space-y-3">
              {receiptItems.map(item => {
                const reasons = item.review ? [...new Set(Object.values(item.review))] : []
                return (
                  <div key={item.id} className="space-y-1">
                    <div className="grid grid-cols-[1fr_1fr_2.5rem] items-end gap-2 sm:grid-cols-[1fr_75px_105px_40px]">
                      <div className="col-span-3 sm:col-span-1">
                        <Field label="Product">
                          <input
                            value={item.name}
                            onChange={event =>
                              updateReceiptItem(item.id, 'name', event.target.value)
                            }
                            className={`${fieldClass} ${item.review?.name ? flaggedClass : ''}`}
                          />
                        </Field>
                      </div>

                      <Field label="Qty">
                        <input
                          type="text"
                          value={item.quantity}
                          onChange={event =>
                            updateReceiptItem(item.id, 'quantity', event.target.value)
                          }
                          className={`${fieldClass} ${item.review?.quantity ? flaggedClass : ''}`}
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
                          className={`${fieldClass} ${item.review?.price ? flaggedClass : ''}`}
                        />
                      </Field>

                      <button
                        type="button"
                        onClick={() => removeReceiptItem(item.id)}
                        aria-label={`Remove ${item.name || 'receipt item'}`}
                        className="rounded-lg p-2.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>

                    {reasons.map(reason => (
                      <p key={reason} className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                        <AlertTriangle size={13} /> {reason}
                      </p>
                    ))}
                  </div>
                )
              })}
            </div>

            <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900/60 dark:bg-amber-950/20">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Truck size={17} className="text-amber-700 dark:text-amber-400" />
                  <h5 className="text-sm font-semibold">Additional Charges &amp; Adjustments</h5>
                </div>
                <button
                  type="button"
                  onClick={addExtraChargeRow}
                  className="flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-300"
                >
                  <Plus size={13} /> Add Charge
                </button>
              </div>

              <p className="mb-3 text-xs text-slate-500">
                These are kept separate from the products and are never added to product prices. Tick “Keep” only for the ones you want to save. Taxes are usually already included in product prices; discounts are saved as negative amounts.
              </p>

              {extraCharges.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No additional charges or adjustments detected.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {extraCharges.map(charge => (
                    <div
                      key={charge.id}
                      className="grid grid-cols-[auto_1fr_2.5rem] items-end gap-2 sm:grid-cols-[auto_1fr_120px_40px]"
                    >
                      <label className="flex items-center gap-1.5 pb-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={charge.included}
                          onChange={event =>
                            updateExtraCharge(charge.id, 'included', event.target.checked)
                          }
                          className="h-4 w-4 rounded border-slate-300 text-green-600 focus:ring-green-600"
                        />
                        <span>Keep</span>
                      </label>

                      <Field label={
                        charge.kind === 'discount' ? 'Discount'
                          : charge.kind === 'tax' ? 'Tax'
                            : charge.kind === 'rounding' ? 'Round off'
                              : 'Charge / Adjustment'
                      }>
                        <input
                          value={charge.label}
                          onChange={event =>
                            updateExtraCharge(charge.id, 'label', event.target.value)
                          }
                          className={fieldClass}
                        />
                      </Field>

                      <div className="col-span-2 col-start-2 row-start-2 sm:col-auto sm:col-start-auto sm:row-auto sm:row-start-auto">
                        <Field label="Amount (₹)">
                          <input
                            type="number"
                            step="0.01"
                            value={charge.amount}
                            onChange={event =>
                              updateExtraCharge(charge.id, 'amount', event.target.value)
                            }
                            className={fieldClass}
                          />
                        </Field>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeExtraCharge(charge.id)}
                        aria-label={`Remove ${charge.label}`}
                        className="col-start-3 row-start-1 rounded-lg p-2.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950 sm:col-start-auto sm:row-start-auto"
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 max-w-xs">
              <Field label="Store / Platform (optional)">
                <input
                  value={receiptPlatform}
                  onChange={event => setReceiptPlatform(event.target.value)}
                  placeholder="e.g. Blinkit / Local Store"
                  className={fieldClass}
                />
              </Field>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void saveReceiptItems()}
                disabled={savingReceipt}
                className="rounded-xl bg-green-600 px-5 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              >
                {savingReceipt ? 'Saving...' : 'Save Receipt Items'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setReceiptItems([])
                  setExtraCharges([])
                  setOcrMessage('')
                }}
                disabled={savingReceipt}
                className="rounded-xl border border-slate-200 px-4 py-3 text-sm dark:border-slate-700"
              >
                Clear Extracted Items
              </button>
            </div>
          </div>
        )}
      </section>

      {categoryTotals.length > 0 && (
        <section className="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-4 font-bold">Spending by Category</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {categoryTotals.map(([cat, total]) => (
              <div
                key={cat}
                className="flex items-center justify-between rounded-xl border border-slate-100 p-3.5 dark:border-slate-800"
              >
                <span className="text-sm font-medium">{cat}</span>
                <span className="text-sm font-bold text-green-700 dark:text-green-400">
                  {money(total)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-100 p-5 dark:border-slate-800">
          <h3 className="font-bold">Purchase History</h3>
          <span className="text-xs text-slate-500">{purchases.length} records</span>
        </div>

        <div className="overflow-x-auto">
          <table className="rtable w-full min-w-[850px] text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800/60">
              <tr>
                <th className="px-5 py-4">Product</th>
                <th className="px-5 py-4">Category</th>
                <th className="px-5 py-4">Quantity</th>
                <th className="px-5 py-4">Unit Price</th>
                <th className="px-5 py-4">Total</th>
                <th className="px-5 py-4">Date</th>
                <th className="px-5 py-4">Actions</th>
              </tr>
            </thead>
            <tbody>
              {purchases.map(purchase => (
                <tr
                  key={purchase.id}
                  className="border-t border-slate-100 dark:border-slate-800"
                >
                  <td className="px-5 py-4 font-semibold">
                    {purchase.product_name}
                    {(purchase.platform || purchase.bill_reference) && (
                      <span className="mt-1 block text-xs font-normal text-slate-500">
                        {[purchase.platform, purchase.bill_reference].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </td>
                  <td data-label="Category" className="px-5 py-4 text-slate-500">{purchase.category}</td>
                  <td data-label="Quantity" className="px-5 py-4">
                    {purchase.quantity} {purchase.unit}
                  </td>
                  <td data-label="Unit price" className="px-5 py-4">{money(purchase.unit_price)}</td>
                  <td data-label="Total" className="px-5 py-4 font-semibold">{money(purchase.total_price)}</td>
                  <td data-label="Date" className="px-5 py-4 text-slate-500">{purchase.purchase_date}</td>
                  <td data-label="Actions" className="px-5 py-4">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditForm(purchase)}
                        aria-label={`Edit ${purchase.product_name}`}
                        className="rounded-lg p-2 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950"
                      >
                        <Pencil size={17} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePurchase(purchase.id)}
                        aria-label={`Delete ${purchase.product_name}`}
                        className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {purchases.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-slate-500">
                    No purchases recorded yet. Add a purchase or scan a receipt.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
          <form
            onSubmit={savePurchase}
            noValidate
            className="my-auto w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900"
          >
            <div className="mb-5 flex items-center justify-between">
              <h3 className="text-xl font-bold">
                {editingId !== null ? 'Edit Purchase' : 'Add Purchase'}
              </h3>
              <button
                type="button"
                onClick={closeForm}
                className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close form"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4">
              <Field label="Product Name">
                <input
                  value={form.product_name}
                  onChange={e => setForm({ ...form, product_name: e.target.value })}
                  className={fieldClass}
                  placeholder="e.g. Milk"
                />
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Category">
                  <select
                    value={form.category}
                    onChange={e => setForm({ ...form, category: e.target.value })}
                    className={fieldClass}
                  >
                    {categories.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </Field>

                <Field label="Purchase Date">
                  <input
                    type="date"
                    max={today()}
                    value={form.purchase_date}
                    onChange={e => setForm({ ...form, purchase_date: e.target.value })}
                    className={fieldClass}
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Quantity">
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={form.quantity}
                    onChange={e => setForm({ ...form, quantity: e.target.value })}
                    className={fieldClass}
                  />
                </Field>

                <Field label="Unit">
                  <select
                    value={form.unit}
                    onChange={e => setForm({ ...form, unit: e.target.value })}
                    className={fieldClass}
                  >
                    {units.map(u => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </Field>

                <Field label="Unit Price (₹)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.unit_price}
                    onChange={e => setForm({ ...form, unit_price: e.target.value })}
                    className={fieldClass}
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Platform / Store (optional)">
                  <input
                    value={form.platform}
                    onChange={e => setForm({ ...form, platform: e.target.value })}
                    className={fieldClass}
                    placeholder="e.g. Local Store"
                  />
                </Field>

                <Field label="Bill Reference (optional)">
                  <input
                    value={form.bill_reference}
                    onChange={e => setForm({ ...form, bill_reference: e.target.value })}
                    className={fieldClass}
                    placeholder="e.g. INV-101"
                  />
                </Field>
              </div>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={closeForm}
                disabled={saving}
                className="flex-1 rounded-xl border border-slate-200 py-3 text-sm font-semibold dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-green-600 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : editingId !== null ? 'Save Changes' : 'Save Purchase'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

export default Spending