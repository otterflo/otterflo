/** Line icons from the Paper boards, 24 grid. */

type IconProps = { className?: string; size?: number; color?: string };

const svgProps = (size: number, className?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  className: `shrink-0 ${className ?? ""}`,
  "aria-hidden": true,
  focusable: false,
});

export function CheckIcon({ className, size = 18, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M5 12.5L9.5 17L19 7.5" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PlusIcon({ className, size = 20, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M12 5V19M5 12H19" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function MinusIcon({ className, size = 20, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M5 12H19" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function CopyIcon({ className, size = 16, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <rect x="8.5" y="8.5" width="12" height="12" rx="3" fill="none" stroke={color} strokeWidth="1.5" />
      <path
        d="M15.5 8.5V6.5C15.5 4.84 14.16 3.5 12.5 3.5H6.5C4.84 3.5 3.5 4.84 3.5 6.5V12.5C3.5 14.16 4.84 15.5 6.5 15.5H8.5"
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MenuIcon({ className, size = 20, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M4 7H20M4 12H20M4 17H20" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function CloseIcon({ className, size = 20, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M6 6L18 18M18 6L6 18" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function WandIcon({ className, size = 34, color = "#FFFFFF" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path
        d="M13.93 12.78L11.78 10.63C11.48 10.34 11.34 10.19 11.18 10.11C10.88 9.96 10.53 9.96 10.23 10.11C10.07 10.19 9.92 10.34 9.63 10.63C9.34 10.92 9.19 11.07 9.11 11.23C8.96 11.53 8.96 11.88 9.11 12.18C9.19 12.34 9.34 12.48 9.63 12.78L11.78 14.93M13.93 12.78L20.37 19.22C20.66 19.52 20.81 19.66 20.89 19.82C21.04 20.12 21.04 20.47 20.89 20.77C20.81 20.93 20.66 21.08 20.37 21.37C20.08 21.66 19.93 21.81 19.77 21.89C19.47 22.04 19.12 22.04 18.82 21.89C18.66 21.81 18.52 21.66 18.22 21.37L11.78 14.93M13.93 12.78L11.78 14.93"
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17 2L17.29 2.8C17.68 3.84 17.87 4.36 18.26 4.74C18.64 5.13 19.16 5.32 20.2 5.71L21 6L20.2 6.29C19.16 6.68 18.64 6.87 18.26 7.26C17.87 7.64 17.68 8.16 17.29 9.2L17 10L16.71 9.2C16.32 8.16 16.13 7.64 15.74 7.26C15.36 6.87 14.84 6.68 13.8 6.29L13 6L13.8 5.71C14.84 5.32 15.36 5.13 15.74 4.74C16.13 4.36 16.32 3.84 16.71 2.8L17 2Z"
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6 4L6.22 4.6C6.51 5.38 6.66 5.77 6.94 6.06C7.23 6.34 7.62 6.49 8.4 6.78L9 7L8.4 7.22C7.62 7.51 7.23 7.66 6.94 7.94C6.66 8.23 6.51 8.62 6.22 9.4L6 10L5.78 9.4C5.49 8.62 5.34 8.23 5.06 7.94C4.77 7.66 4.38 7.51 3.6 7.22L3 7L3.6 6.78C4.38 6.49 4.77 6.34 5.06 6.06C5.34 5.77 5.49 5.38 5.78 4.6L6 4Z"
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DocIcon({ className, size = 15, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path
        d="M14 3.5H7C5.9 3.5 5 4.4 5 5.5V18.5C5 19.6 5.9 20.5 7 20.5H17C18.1 20.5 19 19.6 19 18.5V8.5L14 3.5Z"
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M14 3.5V8.5H19M8.5 13H15.5M8.5 16.5H13" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ArrowUpRightIcon({ className, size = 13, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M7 17L17 7M9 7H17V15" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ListIcon({ className, size = 18, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M9 6H20M9 12H20M9 18H20" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" />
      <path d="M4.5 6H4.51M4.5 12H4.51M4.5 18H4.51" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function ChevronDownIcon({ className, size = 16, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path d="M6 9L12 15L18 9" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ShieldIcon({ className, size = 18, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path
        d="M12 2.75L19.5 5.75V11.5C19.5 16.1 16.3 19.9 12 21.25C7.7 19.9 4.5 16.1 4.5 11.5V5.75L12 2.75Z"
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M8.75 12L11 14.25L15.5 9.75" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function HeadsetIcon({ className, size = 18, color = "currentColor" }: IconProps) {
  return (
    <svg {...svgProps(size, className)}>
      <path
        d="M4 12C4 7.58 7.58 4 12 4C16.42 4 20 7.58 20 12V17C20 18.66 18.66 20 17 20H15.5V14H20M4 12V17C4 18.66 5.34 20 7 20H8.5V14H4"
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** GitHub's mark, white, for the dark GitHub tile. Shown only when `site.githubUrl` is set. */
export function GitHubTile({ className, size = 20, glyph = 12 }: { className?: string; size?: number; glyph?: number }) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-[5px] bg-[#181717] ${className ?? ""}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={glyph} height={glyph} viewBox="0 0 24 24" focusable="false">
        <path
          d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
          fill="#FFFFFF"
        />
      </svg>
    </span>
  );
}
