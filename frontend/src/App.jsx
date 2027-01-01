import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';

const Products = lazy(() => import('./pages/Products'));
const Customers = lazy(() => import('./pages/Customers'));
const Orders = lazy(() => import('./pages/Orders'));
const Debts = lazy(() => import('./pages/Debts'));
const Finance = lazy(() => import('./pages/Finance'));
const Reports = lazy(() => import('./pages/Reports'));

// Shared Components
import { Sidebar, LoadingSpinner, ErrorBoundary } from './components/shared';

function App() {
  return (
    <Router>
      <div className="flex bg-gray-900 min-h-screen font-sans">
        <Sidebar />
        <main className="flex-1 min-w-0 md:ml-64 pt-16 md:pt-0 print:ml-0 print:pt-0">
          <ErrorBoundary>
            <Suspense fallback={<LoadingSpinner />}>
              <Routes>
                <Route path="/" element={<Navigate to="/orders" replace />} />
                <Route path="/products" element={<Products />} />
                <Route path="/orders" element={<Orders />} />
                <Route path="/customers" element={<Customers />} />
                <Route path="/finance" element={<Finance />} />
                <Route path="/debts" element={<Debts />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="*" element={<div className="p-10 text-xl text-gray-300">Sayfa bulunamadı.</div>} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </Router>
  );
}

export default App;
