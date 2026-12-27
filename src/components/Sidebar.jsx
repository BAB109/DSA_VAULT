import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, PlusCircle, BookOpen, RotateCcw,
  BarChart2, Settings, Menu, X, LogOut,
  GraduationCap, ListTodo,
} from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { BrandMark } from './BrandMark';

const navItems = [
  { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/add', icon: PlusCircle, label: 'Add Problem' },
  { to: '/library', icon: BookOpen, label: 'Problem Library' },
  { to: '/revision', icon: RotateCcw, label: 'Revision Center' },
  { to: '/widget/tasks', icon: ListTodo, label: 'Daily Tasks' },
  { to: '/analytics', icon: BarChart2, label: 'Analytics' },
  { to: '/cs-fundamentals', icon: GraduationCap, label: 'CS Fundamentals' },
  { to: '/settings', icon: Settings, label: 'Settings' },
];

function NavItem({ to, icon: Icon, label, onClick }) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      onClick={onClick}
      className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
    >
      <Icon size={18} />
      <span>{label}</span>
    </NavLink>
  );
}

/** Derive initials from a username for the avatar */
function initials(username = '') {
  return username.slice(0, 2).toUpperCase() || '??';
}

export function Sidebar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const { session, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  const closeMobile = () => setMobileOpen(false);

  return (
    <>
      {/* Mobile Top Header Bar */}
      <header className="lg:hidden fixed top-0 left-0 right-0 h-14 bg-panel-dark border-b border-panel-dark-line z-30 flex items-center justify-between px-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setMobileOpen(true)}
            className="p-1.5 text-on-panel-dark-muted hover:text-on-panel-dark hover:bg-panel-dark-line rounded-lg transition-colors focus:ring-2 focus:ring-light-secondary focus:outline-none cursor-pointer"
            aria-label="Open navigation menu"
          >
            <Menu size={20} />
          </button>
          <div className="flex items-center gap-2.5">
            <BrandMark size="sm" />
            <span className="font-bold text-on-panel-dark text-sm tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
              DSA Vault
            </span>
          </div>
        </div>
      </header>

      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 bg-black/60 backdrop-blur-xs z-40 transition-opacity"
          onClick={closeMobile}
        />
      )}

      {/* Sidebar panel */}
      <aside
        className={`
          fixed top-0 left-0 h-full w-64 bg-panel-dark ruled-notebook border-r border-panel-dark-line flex flex-col z-50
          transition-transform duration-200 ease-in-out
          ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}
          lg:translate-x-0 lg:static lg:flex shrink-0
        `}
      >
        {/* Brand */}
        <div className="flex items-center justify-between px-5 py-5 border-b border-panel-dark-line">
          <div className="flex items-center gap-3">
            <BrandMark size="md" />
            <div>
              <p className="text-on-panel-dark font-bold text-sm leading-none tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
                DSA Vault
              </p>
              <p className="text-on-panel-dark-muted text-xs mt-1">Learning Journal</p>
            </div>
          </div>
          <button
            onClick={closeMobile}
            className="lg:hidden p-1.5 text-on-panel-dark-muted hover:text-on-panel-dark hover:bg-panel-dark-line rounded-lg transition-colors cursor-pointer"
            aria-label="Close sidebar"
          >
            <X size={18} />
          </button>
        </div>

        {/* Nav items */}
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {navItems.map((item) => (
            <NavItem key={item.to} {...item} onClick={closeMobile} />
          ))}
        </nav>

        {/* User footer */}
        <div className="px-4 py-4 border-t border-panel-dark-line">
          {session ? (
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-panel-dark-line">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 bg-light-secondary rounded-lg flex items-center justify-center text-light-on-secondary text-sm font-semibold shrink-0">
                  {initials(session.username)}
                </div>
                <div className="min-w-0">
                  <p className="text-on-panel-dark text-sm font-semibold truncate">{session.username}</p>
                  <p className="text-on-panel-dark-muted text-xs">DSA prep</p>
                </div>
              </div>
              <button
                onClick={handleLogout}
                disabled={loggingOut}
                title="Sign out"
                className="p-2 text-on-panel-dark-muted hover:text-on-panel-dark hover:bg-panel-dark rounded-md transition-colors disabled:opacity-40 cursor-pointer shrink-0"
                aria-label="Sign out"
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <p className="text-on-panel-dark-muted text-xs italic">Not signed in</p>
          )}
        </div>
      </aside>
    </>
  );
}
