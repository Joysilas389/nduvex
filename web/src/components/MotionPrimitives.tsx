import { motion, useMotionTemplate, useMotionValue, useReducedMotion, useScroll, useSpring } from "motion/react";
import type { MouseEvent, ReactNode } from "react";

/** Unified precision easing curve inspired by calibrated scientific instruments. */
export const EASE_SCI = [0.22, 1, 0.36, 1] as const;

/** Snappy spring for shared-element layoutId tab pills & tactile controls. */
export const SPRING_SNAPPY = { type: "spring", stiffness: 460, damping: 34, mass: 0.8 } as const;

/** Smooth spring for cards and view containers. */
export const SPRING_CARD = { type: "spring", stiffness: 320, damping: 28 } as const;

/** Standard view/studio transition preset. */
export const VIEW_TRANSITION = {
  initial: { opacity: 0, y: 10, scale: 0.995 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -6, scale: 0.995 },
  transition: { duration: 0.22, ease: EASE_SCI },
} as const;

/** Hairline scroll-progress indicator anchored along the bottom of the sticky navbar. */
export function ScrollProgressBar() {
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 320, damping: 36, restDelta: 0.001 });
  if (reduce) return null;
  return <motion.div className="nd-scroll-rail" style={{ scaleX }} aria-hidden="true" />;
}

/**
 * Refined scientific ambient backdrop for the landing hero:
 * crisp coordinate dot grid + 3 slow GPU-composited mesh orbs + subtle signal sweep.
 * Strictly contained inside `.nd-landing` (isolation: isolate; z-index: 0) so it NEVER overlaps `.nd-navbar`.
 */
export function ScientificMesh() {
  const reduce = useReducedMotion();
  return (
    <div className="nd-aura" aria-hidden="true">
      <div className="nd-mesh-grid" />
      {!reduce && (
        <>
          <span className="nd-aura-1" />
          <span className="nd-aura-2" />
          <span className="nd-aura-3" />
          <svg className="nd-mesh-wave" viewBox="0 0 1200 180" preserveAspectRatio="none">
            <motion.path
              d="M0 110 Q 150 45, 300 95 T 600 85 T 900 105 T 1200 75"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray="6 6"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 0.22 }}
              transition={{ duration: 1.4, ease: EASE_SCI }}
            />
            <motion.path
              d="M0 135 Q 180 85, 360 125 T 720 110 T 1080 130 L 1200 118"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 0.14 }}
              transition={{ duration: 1.8, delay: 0.15, ease: EASE_SCI }}
            />
          </svg>
        </>
      )}
    </div>
  );
}

/** Tactile card with a subtle optical spotlight following the pointer. */
export function InstrumentCard({
  children,
  className = "",
  onClick,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const reduce = useReducedMotion();
  const mx = useMotionValue(-200);
  const my = useMotionValue(-200);
  const bg = useMotionTemplate`radial-gradient(260px circle at ${mx}px ${my}px, rgba(var(--bs-primary-rgb), 0.095), transparent 72%)`;

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    if (reduce) return;
    const r = e.currentTarget.getBoundingClientRect();
    mx.set(e.clientX - r.left);
    my.set(e.clientY - r.top);
  };

  const onLeave = () => {
    mx.set(-200);
    my.set(-200);
  };

  return (
    <motion.div
      className={`nd-instrument ${className}`}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      onClick={onClick}
      whileHover={reduce ? undefined : { y: -3 }}
      whileTap={onClick && !reduce ? { scale: 0.99 } : undefined}
      transition={SPRING_CARD}
      style={{ cursor: onClick ? "pointer" : undefined }}
    >
      {!reduce && <motion.div className="nd-instrument-glow" style={{ background: bg }} aria-hidden="true" />}
      <div className="position-relative h-100">{children}</div>
    </motion.div>
  );
}
