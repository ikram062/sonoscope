import { Route, Routes, useLocation } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Frame } from "./components/shell";
import { page } from "./lib/motion";
import HomePage from "./pages/home/home";
import UploadPage from "./pages/upload/upload";
import ProcessingPage from "./pages/processing/processing";
import ResultPage from "./pages/result/result";
import LibraryPage from "./pages/library/library";
import StemsPage from "./pages/stems/stems";

function AnimatedRoutes() {
  const location = useLocation();
  // The result page and its editor share a key so switching between them
  // animates in place instead of swapping pages.
  const key = location.pathname.replace(/\/edit$/, "");

  return (
    <AnimatePresence
      mode="wait"
      onExitComplete={() => window.scrollTo(0, 0)}
    >
      <motion.div key={key} variants={page} initial="hidden" animate="show" exit="exit">
        {/* Passing `location` freezes it for the page that is animating out. */}
        <Routes location={location}>
          <Route path="/" element={<HomePage />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/processing" element={<ProcessingPage />} />
          <Route path="/stems" element={<StemsPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/result/:id/*" element={<ResultPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export default function SonoscopeApp() {
  return (
    <MotionConfig reducedMotion="user">
      <Frame>
        <AnimatedRoutes />
      </Frame>
    </MotionConfig>
  );
}
