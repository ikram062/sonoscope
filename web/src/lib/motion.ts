import { motion, type Transition, type Variants } from "motion/react";
import { Link } from "react-router-dom";

/** A react-router Link with motion props. */
export const MotionLink = motion.create(Link);

export const ease = [0.2, 0, 0, 1] as const;
/** Short, critically damped: things settle without bouncing. */
export const spring: Transition = { type: "spring", stiffness: 500, damping: 40 };

/** Route-level wrapper. Its variant labels propagate to every child using `variants`. */
export const page: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.2, ease } },
  exit: { opacity: 0, transition: { duration: 0.12, ease } },
};

export const stagger = (gap = 0.04, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: gap, delayChildren: delay } },
});

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease } },
};
