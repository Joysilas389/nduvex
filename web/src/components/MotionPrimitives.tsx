import { motion, useMotionTemplate, useMotionValue, useReducedMotion, useScroll, useSpring } from "motion/react";
import type { MouseEvent, ReactNode } from "react";
import type { StudioId } from "../project/types";

/** Unified precision easing curve inspired by calibrated scientific instruments. */
export const EASE_SCI = [0.22, 1, 0.36, 1] as const;

/** Hairline scroll-progress indicator anchored along the bottom of the sticky navbar. */
export function ScrollProgressBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 320, damping: 36, restDelta: 0.001 });
  return <motion.div className="nd-scroll-rail" style={{ scaleX }} aria-hidden="true" />;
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
  const bg = useMotionTemplate`radial-gradient(240px circle at ${mx}px ${my}px, rgba(var(--bs-primary-rgb), 0.085), transparent 72%)`;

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
      transition={{ type: "spring", stiffness: 380, damping: 30 }}
      style={{ cursor: onClick ? "pointer" : undefined }}
    >
      {!reduce && <motion.div className="nd-instrument-glow" style={{ background: bg }} aria-hidden="true" />}
      <div className="position-relative h-100">{children}</div>
    </motion.div>
  );
}

const NODES: { id: StudioId; label: string; sub: string; icon: string; color: string }[] = [
  { id: "clean", label: "Data", sub: "Clean & verify", icon: "bi-database-check", color: "#0f766e" },
  { id: "analyse", label: "Analytic", sub: "Stats & charts", icon: "bi-bar-chart-line", color: "#1d4ed8" },
  { id: "code", label: "Code", sub: "Python · R · SQL", icon: "bi-terminal", color: "#6d28d9" },
  { id: "research", label: "Research", sub: "Paper & poster", icon: "bi-journal-richtext", color: "#b45309" },
];

/**
 * Animated horizontal pipeline illustrating how NDUVEX's four specialist agents
 * pass cleaned data, statistical figures, code, and references seamlessly.
 */
export function AgentPipelineRibbon({ onSelect }: { onSelect?: (s: StudioId) => void }) {
  const reduce = useReducedMotion();
  return (
    <div className="nd-pipeline card nd-card overflow-hidden mt-3" aria-label="Connected specialist workflow">
      <div className="card-body py-3 px-3 px-md-4">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          <div className="d-flex align-items-center gap-2">
            <span className="nd-agent-pulse" />
            <span className="small fw-semibold">Live connected workflow</span>
          </div>
          <span className="text-body-secondary" style={{ fontSize: "0.75rem" }}>
            Click any engineer to jump straight in · zero copy-paste between tools
          </span>
        </div>

        <div className="nd-pipe-track">
          {/* Animated data pulse track (desktop) */}
          <svg className="nd-pipe-svg d-none d-md-block" viewBox="0 0 1000 32" preserveAspectRatio="none" aria-hidden="true">
            <line x1="80" y1="16" x2="920" y2="16" stroke="var(--bs-border-color)" strokeWidth="2" strokeDasharray="4 6" />
            {!reduce && (
              <>
                <motion.circle
                  r="4.5"
                  cy="16"
                  fill="var(--bs-primary)"
                  initial={{ cx: 80, opacity: 0 }}
                  animate={{ cx: [80, 920], opacity: [0, 1, 1, 0] }}
                  transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
                />
                <motion.circle
                  r="3.5"
                  cy="16"
                  fill="#10b981"
                  initial={{ cx: 80, opacity: 0 }}
                  animate={{ cx: [80, 920], opacity: [0, 0.9, 0.9, 0] }}
                  transition={{ duration: 3.4, delay: 1.7, repeat: Infinity, ease: "easeInOut" }}
                />
              </>
            )}
          </svg>

          <div className="row g-2 position-relative" style={{ zIndex: 1 }}>
            {NODES.map((n, i) => (
              <div className="col-6 col-md-3" key={n.id}>
                <motion.button
                  type="button"
                  className="nd-pipe-node w-100 h-100 text-start"
                  onClick={() => onSelect?.(n.id)}
                  initial={reduce ? undefined : { opacity: 0, y: 12 }}
                  animate={reduce ? undefined : { opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: 0.08 * i, ease: EASE_SCI }}
                  whileHover={reduce ? undefined : { y: -2 }}
                  whileTap={reduce ? undefined : { scale: 0.98 }}
                >
                  <span className="nd-pipe-ico" style={{ background: `${n.color}18`, color: n.color }}>
                    <i className={`bi ${n.icon}`} />
                  </span>
                  <span className="min-w-0">
                    <span className="d-block fw-semibold small lh-sm">{n.label} Agent</span>
                    <span className="d-block text-body-secondary text-truncate" style={{ fontSize: "0.72rem" }}>{n.sub}</span>
                  </span>
                </motion.button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Staggered entrance container for cards and sections. */
export function RevealGroup({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.15 }}
      variants={{ hidden: {}, show: { transition: { staggerChildren: 0.06 } } }}
    >
      {children}
    </motion.div>
  );
}

export function RevealItem({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      variants={{
        hidden: { opacity: 0, y: 14 },
        show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE_SCI } },
      }}
    >
      {children}
    </motion.div>
  );
}
