import React from 'react';

type P = { size?: number; className?: string };
const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: false,
});

export const AgentIcon = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}>
    <rect x="4" y="7" width="16" height="12" rx="3" />
    <path d="M12 3v4M9 12h.01M15 12h.01M9.5 15.5c1.5 1 3.5 1 5 0" />
    <path d="M2 12v2M22 12v2" />
  </svg>
);
export const SearchIcon = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);
export const SparkIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
    <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
  </svg>
);
export const SendIcon = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />
  </svg>
);
export const StopIcon = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </svg>
);
export const CloseIcon = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);
export const ExpandIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </svg>
);
export const PlusIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const KeyIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m10.7 12.3 9.3-9.3M17 6l3 3M14 9l2 2" />
  </svg>
);
export const CopyIcon = ({ size = 14, className }: P) => (
  <svg {...base(size)} className={className}>
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
  </svg>
);
export const ChevronDownIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
export const DownloadIcon = ({ size = 14, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </svg>
);
export const UploadIcon = ({ size = 14, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 15V4M7 9l5-5 5 5M5 20h14" />
  </svg>
);
export const PencilIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
  </svg>
);
export const TrashIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
  </svg>
);
export const BookmarkIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
  </svg>
);
export const CheckIcon = ({ size = 16, className }: P) => (
  <svg {...base(size)} strokeWidth={3} className={className}>
    <path d="M20 6 9 17l-5-5" />
  </svg>
);
/** A ticked box with list lines: the step tracker. */
export const ChecklistIcon = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="4" width="7" height="7" rx="1.5" />
    <path d="m4.8 7.6 1.5 1.5 2.6-2.8" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <path d="M14 7.5h7M14 17.5h7" />
  </svg>
);
/** A circled question mark: shortcuts and commands. */
export const HelpIcon = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" />
  </svg>
);
/** A toolbox: the environment tools (services) menu. */
export const ToolsIcon = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="8" width="18" height="12" rx="2" />
    <path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18M10 13v2h4v-2" />
  </svg>
);
/** A box with an arrow leaving it: the link opens in a new tab. */
export const ExternalLinkIcon = ({ size = 14, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </svg>
);
