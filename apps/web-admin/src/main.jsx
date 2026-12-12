import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles/index.css'
import App from './app/App.jsx'
import AppUpdate from './app/AppUpdate.jsx'

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/kpi-worker.js', { updateViaCache: 'none' })
    .catch(error => console.warn('Không đăng ký được ứng dụng KPI', error.name))
}

// BrowserRouter dùng đường dẫn thật (/nhan-su) chứ không phải dấu thăng (#/nhan-su).
// Chạy được vì máy chủ đã trả index.html cho mọi đường dẫn không phải API —
// xem apps/api/index.js, đoạn "Các route không match API sẽ trả về file index.html".
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
      {import.meta.env.PROD && <AppUpdate />}
    </BrowserRouter>
  </StrictMode>,
)
