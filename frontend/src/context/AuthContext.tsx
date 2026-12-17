import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import api from '../services/api'

export type AuthUser = {
  id: number
  email: string
  name: string
  profile_picture: string | null
  theme: 'light' | 'dark' | 'system'
  notify_low_stock: boolean
  notify_expiry: boolean
  notify_shopping: boolean
  created_at: string
}

type AuthContextValue = {
  user: AuthUser | null
  token: string | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (name: string, email: string, password: string) => Promise<void>
  logout: () => void
  refreshUser: () => Promise<void>
  updateProfile: (data: { name?: string; profile_picture?: string | null }) => Promise<void>
  changePassword: (current: string, next: string) => Promise<void>
  updateSettings: (data: Partial<Pick<AuthUser, 'theme' | 'notify_low_stock' | 'notify_expiry' | 'notify_shopping'>>) => Promise<void>
  deleteAccount: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function isUnauthorized(error: unknown) {
  return (error as { response?: { status?: number } })?.response?.status === 401
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [token, setToken] = useState<string | null>(localStorage.getItem('access_token'))
  const [loading, setLoading] = useState(true)

  const applyAuth = useCallback((accessToken: string, authUser: AuthUser) => {
    localStorage.setItem('access_token', accessToken)
    localStorage.setItem('user', JSON.stringify(authUser))
    setToken(accessToken)
    setUser(authUser)
  }, [])

  const clearAuth = useCallback(() => {
    localStorage.removeItem('access_token')
    localStorage.removeItem('user')
    setToken(null)
    setUser(null)
  }, [])

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.get<AuthUser>('/auth/me')
      setUser(res.data)
      localStorage.setItem('user', JSON.stringify(res.data))
    } catch (error) {
      // Only a rejected login (401) ends the session. If the phone is offline or the
      // server is unreachable, keep the person signed in.
      if (isUnauthorized(error)) clearAuth()
    }
  }, [clearAuth])

  useEffect(() => {
    const init = async () => {
      const stored = localStorage.getItem('access_token')
      if (!stored) {
        setLoading(false)
        return
      }
      try {
        const res = await api.get<AuthUser>('/auth/me')
        setUser(res.data)
        setToken(stored)
        localStorage.setItem('user', JSON.stringify(res.data))
      } catch (error) {
        if (isUnauthorized(error)) {
          clearAuth()
        } else {
          // Offline or server not reachable: open the app with the saved profile
          // instead of signing the person out. Data loads again once back online.
          try {
            const saved = localStorage.getItem('user')
            if (saved) {
              setUser(JSON.parse(saved) as AuthUser)
              setToken(stored)
            } else {
              clearAuth()
            }
          } catch {
            clearAuth()
          }
        }
      } finally {
        setLoading(false)
      }
    }
    init()

    const onLogout = () => clearAuth()
    window.addEventListener('auth-logout', onLogout)
    return () => window.removeEventListener('auth-logout', onLogout)
  }, [clearAuth])

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.post<{ access_token: string; user: AuthUser }>('/auth/login', {
      email,
      password,
    })
    applyAuth(res.data.access_token, res.data.user)
  }, [applyAuth])

  const register = useCallback(async (name: string, email: string, password: string) => {
    const res = await api.post<{ access_token: string; user: AuthUser }>('/auth/register', {
      name,
      email,
      password,
    })
    applyAuth(res.data.access_token, res.data.user)
  }, [applyAuth])

  const logout = useCallback(() => {
    clearAuth()
  }, [clearAuth])

  const updateProfile = useCallback(async (data: { name?: string; profile_picture?: string | null }) => {
    const res = await api.patch<AuthUser>('/auth/me', data)
    setUser(res.data)
    localStorage.setItem('user', JSON.stringify(res.data))
  }, [])

  const changePassword = useCallback(async (current: string, next: string) => {
    const res = await api.post('/auth/change-password', {
      current_password: current,
      new_password: next,
    })
    // Changing the password signs out every other device; this device gets a fresh login token.
    const freshToken = res.data?.access_token as string | undefined
    if (freshToken) {
      localStorage.setItem('access_token', freshToken)
      setToken(freshToken)
    }
  }, [])

  const updateSettings = useCallback(async (data: Partial<Pick<AuthUser, 'theme' | 'notify_low_stock' | 'notify_expiry' | 'notify_shopping'>>) => {
    const res = await api.patch<AuthUser>('/auth/settings', data)
    setUser(res.data)
    localStorage.setItem('user', JSON.stringify(res.data))
  }, [])

  const deleteAccount = useCallback(async () => {
    await api.delete('/auth/me')
    clearAuth()
  }, [clearAuth])

  const value = useMemo(
    () => ({
      user,
      token,
      loading,
      login,
      register,
      logout,
      refreshUser,
      updateProfile,
      changePassword,
      updateSettings,
      deleteAccount,
    }),
    [
      user,
      token,
      loading,
      login,
      register,
      logout,
      refreshUser,
      updateProfile,
      changePassword,
      updateSettings,
      deleteAccount,
    ]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
