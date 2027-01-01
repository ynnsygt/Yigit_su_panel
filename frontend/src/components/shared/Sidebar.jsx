import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { 
  Package, ShoppingCart, Users, Wallet, CreditCard, BarChart3
} from 'lucide-react';

const Sidebar = () => {
  const location = useLocation();
  const menuItems = [
    { name: 'Siparişler', path: '/orders', icon: <ShoppingCart size={20} aria-hidden="true" /> },
    { name: 'Müşteriler', path: '/customers', icon: <Users size={20} aria-hidden="true" /> },
    { name: 'Ürünler', path: '/products', icon: <Package size={20} aria-hidden="true" /> },
    { name: 'Cariler', path: '/debts', icon: <CreditCard size={20} aria-hidden="true" /> },
    { name: 'Finans', path: '/finance', icon: <Wallet size={20} aria-hidden="true" /> },
    { name: 'Raporlar', path: '/reports', icon: <BarChart3 size={20} aria-hidden="true" /> },
  ];

  const linkClassName = (isActive) => `flex items-center space-x-3 px-4 py-3 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-blue-400 whitespace-nowrap ${
    isActive
      ? 'bg-blue-600 text-white'
      : 'text-gray-400 hover:bg-gray-700 hover:text-white'
  }`;

  return (
    <>
      <aside className="hidden md:flex w-64 h-screen bg-gray-800 border-r border-gray-700 fixed left-0 top-0 flex-col z-20 print:hidden">
        <div className="p-6 text-2xl font-bold text-blue-400 border-b border-gray-700">
          Yiğit Ticaret Panel
        </div>
        <nav aria-label="Ana menü" className="flex-1 p-4 space-y-2">
          {menuItems.map((item) => {
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                aria-current={isActive ? 'page' : undefined}
                className={linkClassName(isActive)}
              >
                {item.icon}
                <span>{item.name}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <nav aria-label="Mobil ana menü" className="md:hidden fixed top-0 left-0 right-0 h-16 bg-gray-800 border-b border-gray-700 z-30 flex items-center gap-2 px-3 overflow-x-auto print:hidden">
        {menuItems.map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              aria-current={isActive ? 'page' : undefined}
              className={`${linkClassName(isActive)} px-3 py-2 text-sm`}
            >
              {item.icon}
              <span>{item.name}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
};

export default Sidebar;
