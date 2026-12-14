import { useEffect, type ReactNode } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Frame } from "./components/shell";
import { NowPlayingProvider } from "./components/now-playing";
import { AuthProvider, RequireAuth } from "./components/auth";
import { page } from "./lib/motion";
import HomePage from "./pages/home/home";
import UploadPage from "./pages/upload/upload";
import ProcessingPage from "./pages/processing/processing";
import ResultPage from "./pages/result/result";
import LibraryPage from "./pages/library/library";
import { SignInPage, SignUpPage } from "./pages/auth/auth";
import AccountPage from "./pages/account/account";
import StemsPage from "./pages/stems/stems";
import PricingPage from "./pages/pricing/pricing";
import BpmKeyPage from "./pages/tools/bpm-key";
import SongSearchPage from "./pages/search/search";
import { PrivacyPage, TermsPage } from "./pages/legal/legal";
import SpotifyCallbackPage from "./pages/spotify/callback";
import BatchPage from "./pages/batch/batch";
import BlendPage from "./pages/blend/blend";
import { CALLBACK_PATH } from "./lib/spotify";
import { usePreferences } from "./lib/preferences";
import { track } from "./lib/analytics";

/** One animation key per page: the result page and its editor, and each auth flow's steps, share one. */
function pageKey(pathname: string) {
  if (pathname.startsWith("/sign-in")) return "/sign-in";
  if (pathname.startsWith("/sign-up")) return "/sign-up";
  if (pathname.startsWith("/account")) return "/account";
  return pathname.replace(/\/edit$/, "");
}

const guard = (el: ReactNode) => <RequireAuth>{el}</RequireAuth>;

function AnimatedRoutes() {
  const location = useLocation();
  // One pageview per route (not per query string or edit sub-page).
  const key = pageKey(location.pathname);
  useEffect(() => track("$pageview"), [key]);
  return (
    <AnimatePresence mode="wait" onExitComplete={() => window.scrollTo(0, 0)}>
      <motion.div key={pageKey(location.pathname)} variants={page} initial="hidden" animate="show" exit="exit">
        {/* Passing `location` freezes it for the page that is animating out. */}
        <Routes location={location}>
          <Route path="/" element={<HomePage />} />
          <Route path="/sign-in" element={<SignInPage />} />
          <Route path="/sign-up" element={<SignUpPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/tools/bpm-key" element={<BpmKeyPage />} />
          <Route path="/search" element={<SongSearchPage />} />
          <Route path="/blend" element={<BlendPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path={CALLBACK_PATH} element={<SpotifyCallbackPage />} />
          {/* Open to visitors: their first analysis is free, no account needed. */}
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/batch" element={guard(<BatchPage />)} />
          <Route path="/processing" element={<ProcessingPage />} />
          <Route path="/stems" element={guard(<StemsPage />)} />
          <Route path="/library" element={guard(<LibraryPage />)} />
          <Route path="/library/:id/*" element={guard(<ResultPage />)} />
          <Route path="/account/*" element={guard(<AccountPage />)} />
          <Route path="/result/:id/*" element={<ResultPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export default function SonoscopeApp() {
  const { prefs } = usePreferences();
  return (
    <MotionConfig reducedMotion={prefs.reduceMotion ? "always" : "user"}>
      <AuthProvider>
        <NowPlayingProvider>
          <Frame>
            <AnimatedRoutes />
          </Frame>
        </NowPlayingProvider>
      </AuthProvider>
    </MotionConfig>
  );
}
