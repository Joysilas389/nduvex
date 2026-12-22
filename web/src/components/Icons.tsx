// Status icons: shape differs per status so colour is never the only cue.
export const StatusIcon = ({ status, size = 14 }: { status: string; size?: number }) => {
  const s = { width: size, height: size, viewBox: "0 0 16 16", "aria-hidden": true } as const;
  switch (status) {
    case "confirmed_problem":
      return (<svg {...s}><circle cx="8" cy="8" r="7" fill="var(--status-critical)" /><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></svg>);
    case "suspicious":
      return (<svg {...s}><path d="M8 1.5 15 14H1L8 1.5Z" fill="var(--status-serious)" /><path d="M8 6v3.5" stroke="#1a1a1a" strokeWidth="1.6" strokeLinecap="round" /><circle cx="8" cy="11.6" r="0.9" fill="#1a1a1a" /></svg>);
    case "unusual":
      return (<svg {...s}><rect x="2.3" y="2.3" width="11.4" height="11.4" rx="2" transform="rotate(45 8 8)" fill="var(--status-warning)" /><circle cx="8" cy="8" r="1.6" fill="#1a1a1a" /></svg>);
    case "undetermined":
      return (<svg {...s}><circle cx="8" cy="8" r="6.6" fill="none" stroke="var(--status-neutral)" strokeWidth="1.6" strokeDasharray="2.4 1.8" /><path d="M6.4 6.4a1.7 1.7 0 1 1 2.3 1.6c-.4.2-.7.5-.7 1V9.5" stroke="var(--text-secondary)" strokeWidth="1.4" fill="none" strokeLinecap="round" /><circle cx="8" cy="11.4" r="0.8" fill="var(--text-secondary)" /></svg>);
    default:
      return (<svg {...s}><circle cx="8" cy="8" r="7" fill="var(--status-neutral)" /><path d="M8 7.2v4" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" /><circle cx="8" cy="4.8" r="1" fill="#fff" /></svg>);
  }
};
