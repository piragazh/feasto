import { QueryClientProvider } from '@tanstack/react-query';
// NOTE: Toaster import removed — it is rendered by Layout.jsx to avoid duplicate toasts.
import { queryClientInstance } from '@/lib/query-client'
import NavigationTracker from '@/lib/NavigationTracker'
import { pagesConfig } from './pages.config'
import { BrowserRouter as Router, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import React, { Suspense } from 'react';
// NOTE: Toaster is rendered inside Layout.jsx for every page. Do NOT add another Toaster here.
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import RequireAdmin from '@/components/auth/RequireAdmin';
import RequireAuth from '@/components/auth/RequireAuth';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import { NavigationStackProvider } from '@/lib/NavigationStack';
import { StackNavigationAnimator } from '@/lib/StackNavigationAnimator';
const lazyWithRetry = (importFn) =>
  React.lazy(() =>
    importFn().catch(() =>
      new Promise((res) => setTimeout(res, 1500)).then(() => importFn())
    )
  );

const OfflineRiskControlCenter = lazyWithRetry(() => import('./pages/OfflineRiskControlCenter'));
const RestaurantOfflineRiskOverview = lazyWithRetry(() => import('./pages/RestaurantOfflineRiskOverview'));
const ReconciliationDashboard = lazyWithRetry(() => import('./pages/ReconciliationDashboard'));
const IntegrationCreditUsage = lazyWithRetry(() => import('./pages/IntegrationCreditUsage'));
const Finance = lazyWithRetry(() => import('./pages/Finance'));
const SuperAdmin = lazyWithRetry(() => import('./pages/SuperAdmin'));
const AdminDashboard = lazyWithRetry(() => import('./pages/AdminDashboard'));
const AdminRestaurants = lazyWithRetry(() => import('./pages/AdminRestaurants'));
const KioskDashboard = lazyWithRetry(() => import('./pages/KioskDashboard'));
const POSDashboard = lazyWithRetry(() => import('./pages/POSDashboard'));
const WaiterApp = lazyWithRetry(() => import('./pages/WaiterApp'));
const DriverApp = lazyWithRetry(() => import('./pages/DriverApp'));
const TabletDashboard = lazyWithRetry(() => import('./pages/TabletDashboard'));
import Unsubscribe from './pages/Unsubscribe';
import { preloadRestaurantPage } from '@/lib/route-preload';

// Loading fallback for lazy-loaded routes
const RouteLoadingFallback = () => (
  <div className="fixed inset-0 flex items-center justify-center bg-background">
    <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
  </div>
);

const { Pages = {}, Layout } = pagesConfig || {};
const Restaurant = Pages.Restaurant;

// MealDrop's own addresses. Anything else that isn't the platform is a shop's own domain.
const MEALDROP_HOSTS = ['mealdrop.co.uk', 'www.mealdrop.co.uk'];
const isMealDropHost = (hostname) => MEALDROP_HOSTS.includes(hostname) || hostname === 'localhost' || hostname.includes('base44') || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);

// Going straight to a menu (a link, a QR code or a shop's own domain): start its download now.
if (/^\/restaurant\/?$/i.test(window.location.pathname) || (window.location.pathname === '/' && !isMealDropHost(window.location.hostname))) {
  preloadRestaurantPage();
}

// Pages that guests can use. They show straight away instead of waiting for the sign-in check.
const isPublicPage = (pathname) => /^\/(home|restaurant)?\/?$/i.test(pathname);
// The till checks the sign-in itself, and with no connection opens from the copy on
// the device (src/lib/tillOffline.js) - waiting here first could take minutes.
// The driver app does the same (src/lib/useDriverStart.js).
const isTillPage = (pathname) => /^\/(posdashboard|driverapp)\/?$/i.test(pathname);

const StudioPage = Pages.MediaScreenManagement || (() => <Navigate to="/MediaScreenManagement" replace />);

const LayoutWrapper = ({ children, currentPageName }) => Layout ?
  <Layout currentPageName={currentPageName}>{children}</Layout>
  : <>{children}</>;

const CustomDomainRestaurantRoute = ({ customDomainRestaurantId }) => {
  if (!customDomainRestaurantId) {
    return <Navigate to="/Home" replace />;
  }

  return (
    <LayoutWrapper currentPageName="Restaurant">
      <Suspense fallback={<RouteLoadingFallback />}>
        <Restaurant restaurantId={customDomainRestaurantId} />
      </Suspense>
    </LayoutWrapper>
  );
};


const DomainChecker = ({ children }) => {
  const [domainState, setDomainState] = React.useState({ id: null, done: false, error: null });

  React.useEffect(() => {
    const checkDomain = async () => {
      try {
        const hostname = window.location.hostname;
        const cached = sessionStorage.getItem('customDomainRestaurantId');
        const cachedFor = sessionStorage.getItem('customDomainCheckedFor');
        const urlParams = new URLSearchParams(window.location.search);
        const forcedRestaurantId = window.location.pathname === '/' ? urlParams.get('id') : null;
        const isPlatform = isMealDropHost(hostname);

        if (forcedRestaurantId) {
          console.log('[DomainChecker] Using forced custom-domain restaurant context:', forcedRestaurantId);
          // Set before anything renders: the header and footer read the shop from here.
          sessionStorage.setItem('customDomainRestaurantId', forcedRestaurantId);
          setDomainState({ id: forcedRestaurantId, done: true, error: null });
          return;
        }

        if (isPlatform) {
          console.log('[DomainChecker] Platform domain detected:', hostname);
          setDomainState({ id: null, done: true, error: null });
          return;
        }
        console.log('[DomainChecker] Custom domain detected:', hostname);
        
        if (cached && cachedFor === hostname) {
          console.log('[DomainChecker] Using cached restaurant ID:', cached);
          setDomainState({ id: cached, done: true, error: null });
          return;
        }
        
        try {
          const { base44 } = await import('@/api/base44Client');
          console.log('[DomainChecker] Querying for restaurant with custom_domain:', hostname);
          let restaurants = [];
          let fallbackRestaurants = [];

          try {
            restaurants = await base44.entities.Restaurant.filter({ custom_domain: hostname, domain_verified: true });
            // CRIT-3 FIX: Validate response is array, not HTML/malformed
            if (!Array.isArray(restaurants)) {
              throw new Error(`Invalid restaurants response (not an array). Backend may have returned HTML or error page.`);
            }
          } catch (primaryError) {
            const message = primaryError?.message || '';
            if (/Unexpected token|JSON|HTML|doctype|Network Error|Failed to fetch|not an array/i.test(message)) {
              throw new Error(`Custom-domain API bootstrap failed while loading restaurant mapping for ${hostname}. The backend origin is likely wrong or returned HTML instead of JSON.`);
            }
            throw primaryError;
          }

          if (!restaurants?.length) {
            fallbackRestaurants = await base44.entities.Restaurant.filter({ custom_domain: hostname });
            // CRIT-2 FIX: Validate fallback response is array (not HTML/error)
            if (!Array.isArray(fallbackRestaurants)) {
              throw new Error(`Invalid fallback restaurants response (not an array). Backend may have returned HTML or error page.`);
            }
            if (fallbackRestaurants?.[0]) {
              sessionStorage.setItem('customDomainRestaurantId', fallbackRestaurants[0].id);
              sessionStorage.setItem('customDomainCheckedFor', hostname);
              setDomainState({ id: fallbackRestaurants[0].id, done: true, error: null });
              return;
            }
          }
          const found = restaurants?.[0];
          if (found) {
            console.log('[DomainChecker] Found restaurant:', found.id, found.name);
            sessionStorage.setItem('customDomainRestaurantId', found.id);
            sessionStorage.setItem('customDomainCheckedFor', hostname);
            setDomainState({ id: found.id, done: true, error: null });
          } else {
            console.log('[DomainChecker] No verified restaurant found for custom domain');
            setDomainState({ id: null, done: true, error: null });
          }
        } catch (e) {
          console.error('[DomainChecker] Error querying restaurant:', e?.message || e);
          setDomainState({ id: null, done: true, error: e?.message || 'Failed to check custom domain' });
        }
      } catch (e) {
        console.error('[DomainChecker] Unexpected error:', e?.message || e);
        setDomainState({ id: null, done: true, error: e?.message || 'Unexpected error' });
      }
    };
    checkDomain();
  }, []);

  if (!domainState.done) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
      </div>
    );
  }

  if (domainState.error) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background p-4">
        <div className="max-w-md text-center">
          <div className="text-red-600 font-bold mb-2">⚠️ Domain Check Error</div>
          <p className="text-sm text-gray-600 mb-4">{domainState.error}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-orange-500 text-white rounded hover:bg-orange-600"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return children({ customDomainRestaurantId: domainState.id });
};

const AuthenticatedApp = ({ customDomainRestaurantId }) => {
  const { isLoadingAuth, isLoadingPublicSettings, authError } = useAuth();
  const { pathname } = useLocation();

  // Show loading spinner while checking app public settings or auth
  if ((isLoadingPublicSettings || isLoadingAuth) && !isPublicPage(pathname) && !isTillPage(pathname)) {
    return (
      <div className="fixed inset-0 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
      </div>
    );
  }

  // Handle authentication errors
  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else {
      // Step 4: Show visible fatal error UI with technical details for admins/devs
      const isDev = window.location.hostname.includes('localhost') || window.location.hostname.includes('127.0.0.1');
      return (
        <div className="min-h-screen bg-red-50 flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white rounded-lg shadow-lg p-8 border-l-4 border-red-600">
            <div className="text-center">
              <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <span className="text-3xl">⚠️</span>
              </div>
              <h2 className="text-2xl font-bold text-gray-900 mb-2">Unable to Load App</h2>
              <p className="text-red-700 font-medium mb-4 text-sm">{authError.message || 'An error occurred during app initialization'}</p>
              
              {isDev && (
                <div className="text-left bg-gray-900 text-gray-100 rounded p-4 mb-4 font-mono text-xs overflow-auto max-h-40 border border-gray-700">
                  <div className="font-semibold mb-2 text-gray-400">Debug Info:</div>
                  <div>Frontend: {window.location.hostname}</div>
                  <div>AppId: {import.meta.env.VITE_BASE44_APP_ID || 'unknown'}</div>
                  <div>Error Type: {authError.type}</div>
                  {authError.data?.status && <div>Status: {authError.data.status}</div>}
                  <div className="mt-2 text-yellow-400">Check browser console for full logs</div>
                </div>
              )}
              
              <button
                onClick={() => window.location.reload()}
                className="w-full px-4 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors mb-2"
              >
                Retry
              </button>
              
              {isDev && (
                <button
                  onClick={() => window.location.href = '/'}
                  className="w-full px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-900 rounded-lg font-medium transition-colors text-sm"
                >
                  Go Home
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }
  }

  // Render the main app with lazy loading and stack-based navigation
  return (
    <NavigationStackProvider>
      <StackNavigationAnimator>
        <Routes>
           <Route
            path="/"
            element={customDomainRestaurantId ? (
              <CustomDomainRestaurantRoute customDomainRestaurantId={customDomainRestaurantId} />
            ) : (
              <Suspense fallback={<RouteLoadingFallback />}>
                <LayoutWrapper currentPageName="Home">
                  <Pages.Home />
                </LayoutWrapper>
              </Suspense>
            )}
          />
          {Object.entries(Pages).map(([path, Page]) => {
            if (path.toLowerCase() === 'home' || path.toLowerCase() === 'restaurant' || 
                path.toLowerCase() === 'offlineriskccontrolcenter' || path.toLowerCase() === 'restaurantofflineriskoverview' || 
                path.toLowerCase() === 'reconciliationdashboard') {
              return null;
            }

            return (
              <Route
                key={path}
                path={`/${path}`}
                element={
                  <Suspense fallback={<RouteLoadingFallback />}>
                    <LayoutWrapper currentPageName={path}>
                      <Page />
                    </LayoutWrapper>
                  </Suspense>
                }
              />
            );
          })}
          <Route path="/OfflineRiskControlCenter" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="OfflineRiskControlCenter">
                <OfflineRiskControlCenter />
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/RestaurantOfflineRiskOverview" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="RestaurantOfflineRiskOverview">
                <RestaurantOfflineRiskOverview />
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/Finance" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="Finance">
                <Finance />
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/ReconciliationDashboard" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="ReconciliationDashboard">
                <ReconciliationDashboard />
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/IntegrationCreditUsage" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="IntegrationCreditUsage">
                <RequireAdmin>
                  <IntegrationCreditUsage />
                </RequireAdmin>
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/SuperAdmin" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="SuperAdmin">
                <RequireAdmin>
                  <SuperAdmin />
                </RequireAdmin>
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/AdminDashboard" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="AdminDashboard">
                <RequireAdmin>
                  <AdminDashboard />
                </RequireAdmin>
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/AdminRestaurants" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="AdminRestaurants">
                <RequireAdmin>
                  <AdminRestaurants />
                </RequireAdmin>
              </LayoutWrapper>
            </Suspense>
          } />
          <Route
            path="/Restaurant"
            element={
              <LayoutWrapper currentPageName="Restaurant">
                <Suspense fallback={<RouteLoadingFallback />}>
                  <Restaurant />
                </Suspense>
              </LayoutWrapper>
            }
          />
          <Route
            path="/Home"
            element={customDomainRestaurantId ? (
              <Navigate to="/" replace />
            ) : (
              <Suspense fallback={<RouteLoadingFallback />}>
                <LayoutWrapper currentPageName="Home">
                  <Pages.Home />
                </LayoutWrapper>
              </Suspense>
            )}
          />
          <Route path="/KioskDashboard" element={<Suspense fallback={<RouteLoadingFallback />}><KioskDashboard /></Suspense>} />
          <Route path="/POSDashboard" element={<Suspense fallback={<RouteLoadingFallback />}><POSDashboard /></Suspense>} />
          <Route path="/WaiterApp" element={<Suspense fallback={<RouteLoadingFallback />}><WaiterApp /></Suspense>} />
          <Route path="/DriverApp" element={<Suspense fallback={<RouteLoadingFallback />}><DriverApp /></Suspense>} />
          <Route path="/TabletDashboard" element={<Suspense fallback={<RouteLoadingFallback />}><TabletDashboard /></Suspense>} />
          {/* Short address for Screen Studio (also its installed-app start page). Paths are case-insensitive. */}
          <Route path="/studio" element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <LayoutWrapper currentPageName="MediaScreenManagement">
                <StudioPage />
              </LayoutWrapper>
            </Suspense>
          } />
          <Route path="/home" element={<Navigate to="/Home" replace />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />
          <Route path="*" element={<PageNotFound />} />
        </Routes>
      </StackNavigationAnimator>
    </NavigationStackProvider>
  );
};


function App() {
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <NavigationTracker />
          <DomainChecker>
            {({ customDomainRestaurantId }) => (
              <AuthenticatedApp customDomainRestaurantId={customDomainRestaurantId} />
            )}
          </DomainChecker>
        </Router>
        {/* Toaster is rendered by Layout.jsx — removed duplicate from here */}
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App