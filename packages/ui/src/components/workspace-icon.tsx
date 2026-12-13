import type * as React from "react"
import { cn } from "cn"

// These marks identify objects. Permissions, connection health and progress are separate labels.
const marks = {
  connection: (
    <>
      <path fill="#5F98FC" d="M2 6C2 .1 20 .1 20 6C20 11.9 2 11.9 2 6Z" />
      <path fill="#2764D8" d="M2 9C5.5 12.9 16.6 12.9 20 9V11H16C13.2 11 12 13 12 16C5.7 16 2 14.2 2 12.4Z" />
      <path fill="#244FAF" d="M2 15.6Q5.4 18.4 12 18V21.8C6 21.8 2 20.1 2 18Z" />
      <path d="M16.2 12.4V15M20.6 12.4V15M18.4 19V22" stroke="#244FAF" strokeWidth="2.25" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path fill="#2764D8" d="M14 14.7H22.8V16.6A4.4 4.4 0 0 1 14 16.6Z" />
    </>
  ),
  table: (
    <>
      <rect x="1.7" y="3.1" width="20.6" height="17.8" rx="2.7" fill="#2764D8" />
      <rect x="4" y="8.6" width="16" height="10" rx="1" fill="#E1EDFF" />
      <path d="M4 13.6H20M9.3 9V18" stroke="#2764D8" strokeWidth="1.85" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  view: (
    <>
      <path fill="#7748D4" d="M.8 12C5 -1 19 -1 23.2 12C19 25 5 25 .8 12Z" />
      <circle cx="12" cy="12" r="5.3" fill="#fff" />
      <circle cx="12" cy="12" r="3.3" fill="#7748D4" />
      <circle cx="13.2" cy="10.7" r="1.1" fill="#fff" />
    </>
  ),
  materialized: (
    <>
      <path fill="#7748D4" d="M1 9.5C5 -1 19 -1 23 9.5C19 20 5 20 1 9.5Z" />
      <circle cx="12" cy="9.5" r="4.35" fill="#fff" />
      <circle cx="12" cy="9.5" r="2.5" fill="#7748D4" />
      <path d="M4 17.5Q12 24 20 17.5" stroke="#9162D9" strokeWidth="2.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  foreign: (
    <>
      <rect x="1.3" y="4.8" width="17.6" height="16.4" rx="2.7" fill="#0B8276" />
      <path fill="#fff" d="M3.6 10H9.2V13.4H3.6ZM3.6 15.4H9.2V18.9H3.6ZM11.4 15.4H16.4V18.9H11.4Z" />
      <path fill="#BCEADD" d="M8 4H19V13H8Z" />
      <path d="M11 11L21 2M14.8 2H21.5V8.5" stroke="#0B8276" strokeWidth="2.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  repository: (
    <>
      <path fill="#41536F" d="M1 6A3 3 0 0 1 4 3H9L12 6H20Q23 6 23 9V18Q23 21 20 21H4Q1 21 1 18Z" />
      <path d="M8 9V17M8 14Q16 14 16 9" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="8" cy="9" r="1.75" fill="#fff" />
      <circle cx="16" cy="9" r="1.75" fill="#fff" />
      <circle cx="8" cy="17" r="1.75" fill="#fff" />
    </>
  ),
  plugin: (
    <>
      <path fill="#7748D4" d="M6.2 8H17.8Q20 8 20 10C20 14 17 18.5 13.5 18.5V22.4H10.5V18.5C7 18.5 4 14 4 10Q4 8 6.2 8Z" />
      <path d="M8.1 8V2.5M15.9 8V2.5" stroke="#7748D4" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.6 11.6H15.4" stroke="#fff" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  imap: (
    <>
      <rect x="1.3" y="3.3" width="21.4" height="17.4" rx="3" fill="#62718E" />
      <path d="M4.2 7L12 12.6L19.8 7" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15.1 16.5H19" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  email: (
    <>
      <rect x="1" y="3.5" width="22" height="17" rx="3.7" fill="#2764D8" />
      <path d="M3.7 6.8L11 12.2Q12 12.9 13 12.2L20.3 6.8" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  dev_and_chat: (
    <>
      <path fill="#7748D4" d="M1 6Q1 2.5 4.5 2.5H19.5Q23 2.5 23 6V15Q23 18.5 19.5 18.5H13L7 22V18.5H4.5Q1 18.5 1 15Z" />
      <path d="M9.2 7L5.5 10.4L9.2 13.8M14.8 7L18.5 10.4L14.8 13.8" stroke="#fff" strokeWidth="2.15" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  social: (
    <>
      <path d="M17 5L6 12L17 19" stroke="#D33978" strokeWidth="2.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="5.5" cy="12" r="4.3" fill="#D33978" />
      <circle cx="18" cy="5.2" r="4" fill="#D33978" />
      <circle cx="18" cy="18.8" r="4" fill="#D33978" />
    </>
  ),
  ads: (
    <>
      <path fill="#D66320" d="M2 10Q2 7 5 7H8V16H6.9L8.5 21.4L5.7 22.2L3.8 15.8Q2 15.3 2 13.3ZM10 7L18 3V20L10 16Z" />
      <path d="M21 9.1V13.7" stroke="#D66320" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  analytics: (
    <>
      <rect x="1.3" y="13.3" width="5.4" height="8" rx="2.1" fill="#0B8276" />
      <rect x="9.3" y="7.9" width="5.4" height="13.4" rx="2.1" fill="#0B8276" />
      <rect x="17.3" y="2.6" width="5.4" height="18.7" rx="2.1" fill="#0B8276" />
    </>
  ),
  commerce: (
    <>
      <path fill="#228352" d="M3 6.5H21L22.4 18Q22.7 22 19 22H5Q1.3 22 1.6 18Z" />
      <path d="M8 7V6A4 4 0 1 1 16 6V7" stroke="#228352" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.3 11C7.3 17.8 16.7 17.8 16.7 11" stroke="#fff" strokeWidth="2.1" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  files_and_data: (
    <>
      <path fill="#2764D8" d="M1 6Q1 3 4 3H9L12 6H20Q23 6 23 9V17Q23 21 19 21H5Q1 21 1 17Z" />
      <rect x="3.6" y="7.7" width="16.8" height="4" rx="1" fill="#B6D4FF" />
      <rect x="1" y="10" width="22" height="11" rx="2.5" fill="#4783E8" />
    </>
  ),
  more: (
    <>
      <rect x="2" y="2" width="8.8" height="8.8" rx="2.4" fill="#62718E" />
      <circle cx="17.5" cy="6.4" r="4.5" fill="#62718E" />
      <rect x="2" y="13.2" width="8.8" height="8.8" rx="2.4" fill="#62718E" />
      <rect x="13.2" y="13.2" width="8.8" height="8.8" rx="2.4" fill="#62718E" />
    </>
  ),
} as const

export type WorkspaceIconKind = keyof typeof marks

export function WorkspaceIcon({
  kind,
  size = 16,
  className,
  label,
  ...props
}: Omit<React.ComponentProps<"svg">, "children"> & { kind: WorkspaceIconKind; size?: number; label?: string }) {
  return (
    <svg
      data-slot="workspace-icon"
      data-kind={kind}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("shrink-0", className)}
      {...props}
    >
      {marks[kind]}
    </svg>
  )
}

