import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.tsx'
import PwaBanner from './components/PwaBanner.tsx'
import { AuthProvider } from './context/AuthContext.tsx'
import { InventoryProvider } from './context/InventoryContext.tsx'
import { startPwa } from './pwa.ts'
import './index.css'

startPwa()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <InventoryProvider>
          <App />
        </InventoryProvider>
      </AuthProvider>
      <PwaBanner />
    </BrowserRouter>
  </StrictMode>,
)
