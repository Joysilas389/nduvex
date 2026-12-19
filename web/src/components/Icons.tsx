import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 16): SVGProps<SVGSVGElement> => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
});

export const Lock = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>);
export const Upload = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 16V4" /><path d="m6 10 6-6 6 6" /><path d="M4 20h16" /></svg>);
export const Sun = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>);
export const Moon = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></svg>);
export const Cpu = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" /></svg>);
export const Eye = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>);
export const Shield = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6l-8-3Z" /><path d="m9 12 2 2 4-4" /></svg>);
export const File = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5" /></svg>);
export const Chevron = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="m9 6 6 6-6 6" /></svg>);
export const Back = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M15 6 9 12l6 6" /></svg>);
export const Download = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 4v12" /><path d="m6 10 6 6 6-6" /><path d="M4 20h16" /></svg>);
export const Question = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14" /><path d="M12 17h.01" /></svg>);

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
