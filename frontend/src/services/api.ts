import axios from "axios"

// Where the backend lives.
// - Development: "/api" (the Vite dev server forwards it to the backend, see vite.config.ts)
// - Production: set VITE_API_URL to the full backend address, e.g. https://my-backend.example.com/api
export const API_BASE = (import.meta.env.VITE_API_URL || "/api").replace(/\/+$/, "")

const api = axios.create({
  baseURL: API_BASE,
})

// Attach JWT from localStorage on every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("access_token")
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// On 401, clear token so the app can redirect to login
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem("access_token")
      localStorage.removeItem("user")
      // Let the AuthContext react
      window.dispatchEvent(new Event("auth-logout"))
    }
    return Promise.reject(error)
  }
)

export default api
