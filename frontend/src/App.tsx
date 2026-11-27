import { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './store/auth.store';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import Dashboard from './pages/Dashboard';
import ChatPage from './pages/ChatPage';
import ImageGenPage from './pages/ImageGenPage';
import SettingsPage from './pages/SettingsPage';
import OnboardingPage from './pages/OnboardingPage';
import PricingPage from './pages/PricingPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ProtectedRoute from './components/auth/ProtectedRoute';
import LoadingScreen from './components/shared/LoadingScreen';
import { supabase } from './lib/supabase';

import VideoGenPage from './pages/VideoGenPage';
import FeatureRequestPage from './pages/FeatureRequestPage';

import {
  TermsPage,
  PrivacyPage,
  SecurityPage,
  RefundPolicyPage,
  AcceptableUsePage,
  CookiePolicyPage
} from './pages-legal';

import { Toaster } from 'react-hot-toast';
import { UpgradeModal } from './components/shared/UpgradeModal';
import { LimitExceededModal } from './components/shared/LimitExceededModal';
import { DownloadLimitModal } from './components/shared/DownloadLimitModal';
import { UploadAgreementModal } from './components/shared/UploadAgreementModal';
import { MonetagInPagePush, MonetagVignetteBanner } from './components/ads';

import { useUIStore } from './store/ui.store';

if (typeof window !== 'undefined') {
  (window as any).useUIStore = useUIStore;
}

function App() {
  const { initialize } = useAuthStore();

  useEffect(() => {
    // One-time cleanup: remove legacy cache key that is no longer used
    try { localStorage.removeItem('sree_models_cache'); } catch (_) { /* ignore */ }
    initialize();
  }, [initialize]);

  // Handle visibility change to prevent Supabase auth lock bug on tab switch
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return (
    <Router>
      <Toaster position="top-right" />
      <UpgradeModal />
      <LimitExceededModal />
      <DownloadLimitModal />
      <UploadAgreementModal />
      <MonetagInPagePush />
      <MonetagVignetteBanner />
      <Routes>
        {/* Auth Routes */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />

        {/* Onboarding Route (protected — requires auth) */}
        <Route
          path="/onboarding"
          element={
            <OnboardingGuard>
              <OnboardingPage />
            </OnboardingGuard>
          }
        />

        {/* Public/Protected Hybrid Routes */}
        <Route path="/" element={<Navigate to="/chat" replace />} />
        <Route
          path="/chat/:id?"
          element={
            <HybridOnboardingGuard>
              <ChatPage />
            </HybridOnboardingGuard>
          }
        />
        <Route
          path="/dashboard"
          element={
            <HybridOnboardingGuard>
              <Dashboard />
            </HybridOnboardingGuard>
          }
        />
        <Route path="/voice" element={<Navigate to="/voice/chat" replace />} />
        <Route
          path="/voice/chat/:id?"
          element={
            <HybridOnboardingGuard>
              <ChatPage />
            </HybridOnboardingGuard>
          }
        />

        {/* Protected Routes */}
        <Route
          path="/image/:id?"
          element={
            <ProtectedRoute>
              <ImageGenPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/video/:id?"
          element={
            <ProtectedRoute>
              <VideoGenPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <ProtectedRoute>
              <SettingsPage />
            </ProtectedRoute>
          }
        />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/upgrade" element={<Navigate to="/pricing" replace />} />
        <Route
          path="/feature-request"
          element={
            <HybridOnboardingGuard>
              <FeatureRequestPage />
            </HybridOnboardingGuard>
          }
        />

        {/* Public Legal & Compliance Routes */}
        <Route path="/legal" element={<TermsPage />} />
        <Route path="/legal-center" element={<TermsPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/security" element={<SecurityPage />} />
        <Route path="/refund-policy" element={<RefundPolicyPage />} />
        <Route path="/acceptable-use" element={<AcceptableUsePage />} />
        <Route path="/cookies" element={<CookiePolicyPage />} />

        {/* Redirects */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}

/**
 * HybridOnboardingGuard — If a user is logged in (authenticated) but
 * has not completed onboarding, they are redirected to /onboarding.
 * Anonymous (non-logged in) users are allowed to pass through.
 */
function HybridOnboardingGuard({ children }: { children: React.ReactNode }) {
  const { user, loading, initialize } = useAuthStore();

  useEffect(() => {
    initialize();
  }, [initialize]);

  if (loading) {
    return <LoadingScreen />;
  }

  // Logged in but onboarding not completed -> redirect to onboarding wizard
  if (user && user.onboarding_completed === false) {
    return <Navigate to="/onboarding" replace />;
  }

  return <>{children}</>;
}

/**
 * OnboardingGuard — Ensures only authenticated users who haven't
 * completed onboarding can access /onboarding. Already-onboarded
 * users are redirected to the app.
 */
function OnboardingGuard({ children }: { children: React.ReactNode }) {
  const { user, loading, initialize } = useAuthStore();

  useEffect(() => {
    initialize();
  }, [initialize]);

  if (loading) {
    return <LoadingScreen />;
  }

  // Not logged in — redirect to login
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // Already completed onboarding — redirect to app
  if (user.onboarding_completed) {
    return <Navigate to="/chat" replace />;
  }

  return <>{children}</>;
}

export default App;
