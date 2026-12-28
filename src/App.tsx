import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';
import type { AppRoute } from './lib/types';
import { AdminDashboard } from './pages/AdminDashboard';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { DemoClassesPage } from './pages/DemoClassesPage';
import { HomePage } from './pages/HomePage';
import { StudentDashboard } from './pages/StudentDashboard';
import { StudentLoginPage } from './pages/StudentLoginPage';

function routeFromHash(): AppRoute {
  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  switch (hash) {
    case 'demo-classes':
      return 'demo-classes';
    case 'student-login':
      return 'student-login';
    case 'admin-login':
      return 'admin-login';
    case 'student-dashboard':
      return 'student-dashboard';
    case 'admin-dashboard':
      return 'admin-dashboard';
    default:
      return 'home';
  }
}

function AppRouter() {
  const { authReady, role } = useAuth();
  const [route, setRoute] = useState<AppRoute>(() => routeFromHash());

  const navigate = (next: AppRoute) => {
    setRoute(next);
    const targetHash = next === 'home' ? '' : `#/${next}`;
    if (window.location.hash !== targetHash) {
      window.history.pushState(null, '', targetHash || window.location.pathname);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);

  // Protect dashboards and auto-redirect signed-in users away from login pages
  useEffect(() => {
    if (!authReady) return;
    if (route === 'admin-dashboard' && role !== 'admin') {
      navigate('admin-login');
    } else if (route === 'student-dashboard' && role !== 'student') {
      navigate(role === 'admin' ? 'admin-dashboard' : 'student-login');
    } else if (route === 'admin-login' && role === 'admin') {
      navigate('admin-dashboard');
    } else if (route === 'student-login' && role === 'student') {
      navigate('student-dashboard');
    }
  }, [authReady, role, route]);

  if (!authReady && (route === 'student-dashboard' || route === 'admin-dashboard')) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#1D4ED8] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">Loading LEARN &amp; EARN HUB portal...</p>
        </div>
      </div>
    );
  }

  switch (route) {
    case 'demo-classes':
      return <DemoClassesPage onNavigate={navigate} />;
    case 'student-login':
      return <StudentLoginPage onNavigate={navigate} />;
    case 'admin-login':
      return <AdminLoginPage onNavigate={navigate} />;
    case 'student-dashboard':
      return <StudentDashboard onNavigate={navigate} />;
    case 'admin-dashboard':
      return <AdminDashboard onNavigate={navigate} />;
    default:
      return <HomePage onNavigate={navigate} />;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </ErrorBoundary>
  );
}
