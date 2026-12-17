
import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import api from '../services/api'

export type Product = {
  id: number
  name: string
  brand?: string
  barcode?: string
  category: string
  quantity: number
  unit: string
  expiry: string
  price: number
}

type ProductInput = Omit<Product, 'id'>

type InventoryContextValue = {
  products: Product[]
  addProduct: (product: ProductInput) => Promise<void>
  editProduct: (id: number, product: ProductInput) => Promise<void>
  deleteProduct: (id: number) => Promise<void>
  updateQuantity: (id: number, amount: number) => Promise<boolean>
  addFormRequest: number
  requestAddProduct: () => void
  searchQuery: string
  setSearchQuery: (query: string) => void
}

const InventoryContext = createContext<InventoryContextValue | null>(null)

export function InventoryProvider({ children }: { children: ReactNode }) {
  const [products, setProducts] = useState<Product[]>([])
  const [addFormRequest, setAddFormRequest] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    const loadProducts = async () => {
      const token = localStorage.getItem('access_token')
      if (!token) {
        setProducts([])
        return
      }
      try {
        const response = await api.get<Product[]>('/products')
        setProducts(response.data)
      } catch (error) {
        console.error('Failed to load products:', error)
        // Don't alert on 401 – auth layer handles it
        if ((error as { response?: { status?: number } })?.response?.status !== 401) {
          console.warn('Could not load products')
        }
      }
    }

    loadProducts()

    const onReload = () => loadProducts()
    const onLogout = () => setProducts([])
    window.addEventListener('inventory-reload', onReload)
    window.addEventListener('auth-logout', onLogout)
    return () => {
      window.removeEventListener('inventory-reload', onReload)
      window.removeEventListener('auth-logout', onLogout)
    }
  }, [])

  const addProduct = async (product: ProductInput) => {
    try {
      const response = await api.post<Product>('/products', product)
      setProducts(current => [...current, response.data])
    } catch (error) {
      console.error('Failed to add product:', error)
      alert('Could not add product. Please check the backend.')
    }
  }

  const editProduct = async (id: number, product: ProductInput) => {
    try {
      const response = await api.put<Product>(`/products/${id}`, product)

      setProducts(current =>
        current.map(item => item.id === id ? response.data : item)
      )
    } catch (error) {
      console.error('Failed to update product:', error)
      alert('Could not update product.')
    }
  }

  const deleteProduct = async (id: number) => {
    try {
      await api.delete(`/products/${id}`)
      setProducts(current => current.filter(item => item.id !== id))
    } catch (error) {
      console.error('Failed to delete product:', error)
      alert('Could not delete product.')
    }
  }

  const updateQuantity = async (id: number, amount: number): Promise<boolean> => {
    try {
      const response = await api.patch<Product>(
        `/products/${id}/quantity`,
        { amount }
      )

      setProducts(current =>
        current.map(item => item.id === id ? response.data : item)
      )

      return true
    } catch (error) {
      console.error('Failed to update quantity:', error)
      alert('Could not update quantity. Check the stock level.')
      return false
    }
  }

  return (
    <InventoryContext.Provider
      value={{
        products,
        addProduct,
        editProduct,
        deleteProduct,
        updateQuantity,
        addFormRequest,
        requestAddProduct: () => setAddFormRequest(value => value + 1),
        searchQuery,
        setSearchQuery,
      }}
    >
      {children}
    </InventoryContext.Provider>
  )
}

export function useInventory() {
  const context = useContext(InventoryContext)

  if (!context) {
    throw new Error('useInventory must be used inside InventoryProvider')
  }

  return context
}
