import { motion, type Transition, type Variants } from "motion/react";
import { Link } from "react-router-dom";

/** A react-router Link with motion props (whileHover, variants, …). */
export const MotionLink = motion.create(Link);

export const spring: Transition = { type: "spring", stiffness: 380, damping: 30 };
export const softSpring: Transition = { type: "spring", stiffness: 170, damping: 24 };
export const bouncy: Transition = { type: "spring", stiffness: 500, damping: 18 };
export const easeOutExpo = [0.16, 1, 0.3, 1] as const;

/** Route-level wrapper. Its variant labels propagate to every child using `variants`. */
export const page: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.35, ease: easeOutExpo },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.15, ease: [0.4, 0, 1, 1] },
  },
};

export const stagger = (gap = 0.06, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: gap, delayChildren: delay } },
});

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: easeOutExpo } },
};

/** Tap feedback for buttons. Nothing moves on hover: hover only changes colour. */
export const press = {
  whileTap: { scale: 0.98 },
  transition: { duration: 0.1 },
} as const;
