import type * as React from "react"
import { cn } from "cn"

// Each silhouette identifies the file type even when the name is truncated.
const glyphs = {
  md: (
    <>
      <path fill="#3476EB" d="M5.5 1.5H14.2L21 8.3V20A2.5 2.5 0 0 1 18.5 22.5H5.5A2.5 2.5 0 0 1 3 20V4A2.5 2.5 0 0 1 5.5 1.5Z" />
      <path fill="#A5CCFF" d="M14 1.5V6.3Q14 8.5 16.2 8.5H21Z" />
      <path d="M7.2 11.5H16.8M7.2 15H16.8M7.2 18.5H13" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
    </>
  ),
  csv: (
    <>
      <rect x="1.5" y="2.5" width="21" height="19" rx="3.3" fill="color-mix(in srgb, var(--file-accent, #128258) 24%, #128258)" />
      <path d="M1.5 7.5V5.8Q1.5 2.5 4.8 2.5H19.2Q22.5 2.5 22.5 5.8V7.5Z" fill="#2AAF7A" />
      <path d="M5.7 9.3H18.3V17.4H5.7ZM5.7 13.35H18.3M10.7 9.3V17.4" stroke="#fff" strokeWidth="1.65" strokeLinejoin="round" fill="none" />
    </>
  ),
  design: (
    <>
      <path fill="color-mix(in srgb, var(--file-accent, #9666EC) 24%, #9666EC)" d="M3.6 4.3 15 1Q17.8.2 18.6 3L22 14.5Q22.8 17.3 20 18.1L8.6 21.4Q5.8 22.2 5 19.4L1.6 7.9Q.8 5.1 3.6 4.3Z" />
      <rect x="2.5" y="5" width="18.5" height="17.4" rx="3.6" fill="#7441D8" />
      <path fill="#fff" fillRule="evenodd" d="M6 8.3 15.8 10.8 17.5 15.1 13.7 18.9 9.2 17.4ZM10.6 13.4A1.7 1.7 0 1 0 14 13.4A1.7 1.7 0 1 0 10.6 13.4Z" />
      <path stroke="#7441D8" strokeWidth="1.25" d="M6 8.3 11.8 13.4" />
      <path stroke="#fff" strokeWidth="1.55" strokeLinecap="round" d="m15.7 20.1 3.2-3.2" />
    </>
  ),
  task: (
    <>
      <circle cx="12" cy="12" r="10.5" fill="#C86A19" />
      <path d="M7.1 12.3 10.4 15.6 17.5 8.5" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  project: (
    <>
      <path fill="#CB4249" d="M1.2 6Q1.2 3.4 4.1 3.4H8.1Q9.1 3.4 10 4.2L12.2 6H19.6Q22.5 6 22.5 9V18.1Q22.5 20.8 19.5 20.8H4.2Q1.2 20.8 1.2 18Z" />
      <path fill="#FFD1BA" d="M3.5 7.4H20.4V13H3.5Z" />
      <rect x="1.1" y="9" width="21.8" height="11.8" rx="2.7" fill="#EE6259" />
    </>
  ),
  text: (
    <>
      <path fill="#65738B" d="M5.5 1.5H14.2L21 8.3V20A2.5 2.5 0 0 1 18.5 22.5H5.5A2.5 2.5 0 0 1 3 20V4A2.5 2.5 0 0 1 5.5 1.5Z" />
      <path fill="#C3D1DF" d="M14 1.5V6.3Q14 8.5 16.2 8.5H21Z" />
      <path d="M7.7 11.3H16.3M12 11.6V18.4M10.1 18.4H13.9" stroke="#fff" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  document: (
    <>
      <rect x="5" y="1.5" width="16" height="21" rx="2.3" fill="#2357B8" />
      <rect x="8" y="5" width="10" height="1.8" rx="0.8" fill="#8FC1FF" />
      <rect x="8" y="9" width="10" height="1.8" rx="0.8" fill="#8FC1FF" />
      <rect x="8" y="13" width="10" height="1.8" rx="0.8" fill="#8FC1FF" />
      <rect x="1" y="7.4" width="13.5" height="13.5" rx="2.8" fill="#3880FA" />
      <path d="M4 11.5L5.8 17.1L7.9 12.5L9.7 17.1L11.4 11.5" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  pdf: (
    <>
      <path fill="color-mix(in srgb, var(--file-accent, #D93941) 24%, #D93941)" d="M5.5 1.5H14.2L21 8.3V20A2.5 2.5 0 0 1 18.5 22.5H5.5A2.5 2.5 0 0 1 3 20V4A2.5 2.5 0 0 1 5.5 1.5Z" />
      <path fill="#FFA8A1" d="M14 1.5V6.3Q14 8.5 16.2 8.5H21Z" />
      <path d="M6.6 18.4C9.5 16.7 13.9 7.8 10.9 7.8C8.2 8 14.6 17.9 17.4 16.1C19.2 14 9 14.3 6.6 18.4Z" stroke="#fff" strokeWidth="1.65" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  slides: (
    <>
      <path d="M12 17V20.5M8.2 21.5H15.8" stroke="#B64720" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="1" y="2.5" width="22" height="15.8" rx="2.8" fill="#E55E22" />
      <path fill="#fff" d="M10.2 6.4V11H14.8A4.6 4.6 0 1 1 10.2 6.4ZM11.7 5A4.5 4.5 0 0 1 16.2 9.5H11.7Z" />
    </>
  ),
  ebook: (
    <>
      <rect x="3" y="1.2" width="18.5" height="21.6" rx="3.5" fill="#935125" />
      <rect x="5.1" y="1.2" width="16.4" height="18" rx="2.3" fill="#CB7539" />
      <rect x="6.4" y="19.2" width="14.8" height="1.9" rx="1" fill="#FFEAC9" />
      <path fill="#FFF1D7" d="M12.3 1.2H17.8V11L15 9.3L12.3 11Z" />
    </>
  ),
  note: (
    <>
      <rect x="2" y="2" width="20" height="20" rx="3.6" fill="#F0AA22" />
      <path fill="#FFDA64" d="M2 8H22V15L15 22H5.5Q2 22 2 18.5Z" />
      <path fill="#BD7914" d="M15 22V17.5Q15 15 17.5 15H22Z" />
      <path d="M6 11H16M6 15H11" stroke="#8C540F" strokeWidth="1.85" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  form: (
    <>
      <rect x="3" y="3" width="18" height="19.5" rx="3" fill="#6551C5" />
      <rect x="8" y="1" width="8" height="5" rx="1.9" fill="#AE9DFF" />
      <path d="M6.5 10.6L8 12.1L10.5 9.4M13.3 11H17M6.5 16.5L8 18L10.5 15.3M13.3 17H17" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  spreadsheet: (
    <>
      <rect x="4.4" y="2" width="17.8" height="20" rx="2.5" fill="color-mix(in srgb, var(--file-accent, #11966C) 24%, #11966C)" />
      <path d="M8 7H21M8 12H21M8 17H21M16 3V21" stroke="#9CE0BC" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="0.8" y="5.8" width="13" height="13" rx="2.6" fill="#076345" />
      <path d="M5 9.4L9.6 15.3M9.6 9.4L5 15.3" stroke="#fff" strokeWidth="2.1" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  database: (
    <>
      <path fill="#167581" d="M2.2 6V18C2.2 24.5 21.8 24.5 21.8 18V6Z" />
      <path fill="#26AFB8" d="M2.2 6C2.2 -.3 21.8 -.3 21.8 6S2.2 12.3 2.2 6Z" />
      <path d="M2.2 12.5C5.4 17.7 18.6 17.7 21.8 12.5" stroke="#B3F9F5" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  data: (
    <>
      <path fill="#38B996" d="M12 1L23 6.3L12 11.6L1 6.3Z" />
      <path fill="#128360" d="M1 11.8L4.3 10.1L12 14L19.7 10.1L23 11.8L12 17.2Z" />
      <path fill="#075D51" d="M1 17.4L4.3 15.8L12 19.6L19.7 15.8L23 17.4L12 22.8Z" />
    </>
  ),
  json: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="color-mix(in srgb, var(--file-accent, #117974) 24%, #117974)" />
      <path d="M9 5.9Q6.5 5.9 6.5 8.6Q6.5 12 4.5 12Q6.5 12 6.5 15.4Q6.5 18 9 18M15 5.9Q17.5 5.9 17.5 8.6Q17.5 12 19.5 12Q17.5 12 17.5 15.4Q17.5 18 15 18" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  xml: (
    <>
      <path fill="color-mix(in srgb, var(--file-accent, #118E9F) 24%, #118E9F)" d="M5.5 1.5H14.2L21 8.3V20A2.5 2.5 0 0 1 18.5 22.5H5.5A2.5 2.5 0 0 1 3 20V4A2.5 2.5 0 0 1 5.5 1.5Z" />
      <path fill="#8DD4DE" d="M14 1.5V6.3Q14 8.5 16.2 8.5H21Z" />
      <path d="M9.4 10.1L6.7 13L9.4 16M14.6 10.1L17.3 13L14.6 16M13 9.6L11 16.5" stroke="#fff" strokeWidth="1.65" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  notebook: (
    <>
      <rect x="3" y="1.4" width="18" height="21.2" rx="3" fill="#B75C18" />
      <rect x="7.2" y="1.4" width="13.8" height="21.2" rx="2.8" fill="#E67D22" />
      <path d="M2 6H5M2 12H5M2 18H5" stroke="#735034" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="14" cy="12" r="4.8" fill="#fff" />
      <circle cx="14" cy="12" r="2.6" fill="#E67D22" />
    </>
  ),
  chart: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="#087D69" />
      <rect x="5" y="11.6" width="3.2" height="6" rx="1" fill="#fff" />
      <rect x="10.4" y="6" width="3.2" height="11.6" rx="1" fill="#fff" />
      <rect x="15.8" y="9" width="3.2" height="8.6" rx="1" fill="#fff" />
    </>
  ),
  image: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="color-mix(in srgb, var(--file-accent, #C84891) 24%, #C84891)" />
      <circle cx="8.2" cy="8" r="2.1" fill="#FFE5AB" />
      <path fill="#FFF0F7" d="M3.7 16.8L8.3 12.2L11 15L16.6 9.6L20.3 13.7V17Q20.3 19.2 18 19.2H6Q3.7 19.2 3.7 16.8Z" />
    </>
  ),
  vector: (
    <>
      <path fill="#8151D9" d="M12 1.1L2.9 14.2L7 19.2H17L21.1 14.2Z" />
      <rect x="7.3" y="20.2" width="9.4" height="2.7" rx="1.1" fill="#6636B6" />
      <path d="M12 5V12" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12.5" r="2.8" fill="#fff" />
    </>
  ),
  photo: (
    <>
      <rect x="1.3" y="5.6" width="21.4" height="15.7" rx="3.2" fill="#30416B" />
      <path fill="#52648D" d="M5.5 6L7.6 2.3H16.4L18.5 6Z" />
      <circle cx="12" cy="13" r="5.7" fill="#fff" />
      <circle cx="12" cy="13" r="3.9" fill="#4480D7" />
      <circle cx="10.7" cy="11.6" r="1.35" fill="#fff" />
      <circle cx="19.5" cy="8.2" r="1.1" fill="#FF838C" />
    </>
  ),
  video: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="color-mix(in srgb, var(--file-accent, #A73794) 24%, #A73794)" />
      <path fill="#fff" d="M9 7.5Q9 6 10.6 6.9L17.4 11Q19 12 17.4 13L10.6 17.1Q9 18 9 16.5Z" />
    </>
  ),
  audio: (
    <>
      <rect x="1.2" y="1.2" width="21.6" height="21.6" rx="6" fill="color-mix(in srgb, var(--file-accent, #DA427A) 24%, #DA427A)" />
      <path d="M4.8 11V13M8.4 8V16M12 5V19M15.6 7.8V16.2M19.2 10.8V13.2" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  subtitles: (
    <>
      <rect x="1" y="3" width="22" height="17.7" rx="3.4" fill="#6D5397" />
      <path d="M5.7 11.7H8M11.3 11.7H18.4M5.7 15.7H13.2M16.4 15.7H18.4" stroke="#fff" strokeWidth="2.05" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  animation: (
    <>
      <path fill="#D482EE" d="M5.1 1.8H20.7Q23 1.8 23 4.1V17H19V6H5.1Z" />
      <rect x="1" y="7.5" width="16.5" height="14.7" rx="3.4" fill="#8F45C6" />
      <path fill="#fff" d="M7.3 10L14 14.8L7.3 19.5Z" />
    </>
  ),
  code: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="color-mix(in srgb, var(--file-accent, #137D75) 24%, #137D75)" />
      <path d="M7.6 8.5L4.5 12L7.6 15.5M16.4 8.5L19.5 12L16.4 15.5M13.3 6.8L10.7 17.2" stroke="#fff" strokeWidth="2.05" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  javascript: (
    <>
      <rect x="1.6" y="1.6" width="20.8" height="20.8" rx="3.4" fill="color-mix(in srgb, var(--file-accent, #F2C43D) 24%, #F2C43D)" />
      <path d="M9 7V15Q9 18 6.6 18Q4.6 18 4.4 16M19.2 8.1C17.6 5.9 13 6.1 13 9C13 12 19.5 11.8 19.5 15Q19.5 18.2 16 18.2Q13.8 18.2 12.5 16.6" stroke="#4E3816" strokeWidth="2.15" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  typescript: (
    <>
      <rect x="1.6" y="1.6" width="20.8" height="20.8" rx="3.4" fill="color-mix(in srgb, var(--file-accent, #326DCB) 24%, #326DCB)" />
      <path d="M4.3 7.1H11M7.7 7.1V17.5M19 8.1C17.6 6 13.7 6.1 13.7 9.1C13.7 11.5 19.5 11.5 19.5 14.8Q19.5 18 16.2 18Q14 18 12.9 16.5" stroke="#fff" strokeWidth="2.1" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  python: (
    <>
      <path fill="color-mix(in srgb, var(--file-accent, #286B9E) 24%, #286B9E)" d="M6.8 4Q6.8 1.1 11 1.1H13.4Q17.1 1.1 17.1 4V8.2Q17.1 11 14.4 11H9Q5 11 5 15.2V17Q1 17 1 12.2Q1 6.9 5 6.9H11V5.5H6.8Z" />
      <circle cx="10" cy="3.6" r="1.1" fill="#fff" />
      <path fill="#EAB731" d="M17.2 20Q17.2 22.9 13 22.9H10.6Q6.9 22.9 6.9 20V15.8Q6.9 13 9.6 13H15Q19 13 19 8.8V7Q23 7 23 11.8Q23 17.1 19 17.1H13V18.5H17.2Z" />
      <circle cx="14" cy="20.4" r="1.1" fill="#7C5421" />
    </>
  ),
  html: (
    <>
      <path fill="color-mix(in srgb, var(--file-accent, #E46625) 24%, #E46625)" d="M2 2H22L20 19.8L12 23L4 19.8Z" />
      <path d="M16.4 6.5H7.6L8.4 11.4H15.8L15.2 16L12 17L8.8 16L8.6 14.8" stroke="#fff" strokeWidth="2.15" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  css: (
    <>
      <path fill="color-mix(in srgb, var(--file-accent, #3273C8) 24%, #3273C8)" d="M2 2H22L20 19.8L12 23L4 19.8Z" />
      <path d="M7.5 6.6H16.5L15.2 15.8L12 16.9L8.7 15.9L8.4 14.5M10.3 11H15.5" stroke="#fff" strokeWidth="2.15" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  terminal: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="color-mix(in srgb, var(--file-accent, #374359) 24%, #374359)" />
      <path d="M5.1 8.1L9 12L5.1 15.9M12 16.2H18.6" stroke="#A2F4D6" strokeWidth="2.25" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  config: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="#566782" />
      <path d="M5.7 8H18.3M5.7 16H18.3" stroke="#fff" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9.2" cy="8" r="2.9" fill="#fff" />
      <circle cx="14.8" cy="16" r="2.9" fill="#fff" />
    </>
  ),
  archive: (
    <>
      <rect x="2.5" y="4" width="19" height="18.2" rx="2.6" fill="#C67A17" />
      <rect x="1.2" y="1.5" width="21.6" height="5.5" rx="2.2" fill="#EFAF37" />
      <path fill="#fff" d="M10 1.5H12.5V4H10ZM12.5 4H15V6.5H12.5ZM10 6.5H12.5V9H10ZM12.5 9H15V11.5H12.5Z" />
      <rect x="9.1" y="12.3" width="6.3" height="6.9" rx="2" fill="#fff" />
      <rect x="10.9" y="15.4" width="2.7" height="2.2" rx="0.7" fill="#C67A17" />
    </>
  ),
  package: (
    <>
      <path fill="#E7AA55" d="M1.6 6.6L12 1.3L22.4 6.6L12 12Z" />
      <path fill="#BA7020" d="M1.6 8.3L11.2 13.3V23L1.6 17.7Z" />
      <path fill="#8D5319" d="M22.4 8.3L12.8 13.3V23L22.4 17.7Z" />
      <path fill="#FFDE97" d="M6.4 4.1L9.8 2.4L19.5 7.4V13L16.4 14.6V9.1Z" />
    </>
  ),
  disk: (
    <>
      <circle cx="12" cy="12" r="10.7" fill="#627AA2" />
      <path fill="#ABC5EB" d="M3 10Q4 4 10.4 2.7L11.5 8.4L8.6 11.2ZM21 14Q20 20 13.6 21.3L12.5 15.6L15.4 12.8Z" />
      <circle cx="12" cy="12" r="4.3" fill="#fff" />
      <circle cx="12" cy="12" r="2.2" fill="#445981" />
    </>
  ),
  font: (
    <>
      <rect x="1.4" y="1.4" width="21.2" height="21.2" rx="4.4" fill="#6743AD" />
      <path d="M5.6 17.9L10.6 6.6L15.5 17.9M7.7 14H13.7M16.2 7.6H19.4M17.8 7.6V13.4" stroke="#fff" strokeWidth="2.05" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  model: (
    <>
      <path fill="#9F86F2" d="M12 .9L22 6.4L12 11.8L2 6.4Z" />
      <path fill="#7250D2" d="M1 8L11.1 13.5V23L1 17.5Z" />
      <path fill="#50349F" d="M23 8L12.9 13.5V23L23 17.5Z" />
    </>
  ),
  cad: (
    <>
      <path fill="#317DC5" d="M2 19.6V4Q2 1.2 4.3 3.5L21 20Q23 22 20.3 22H4.2Q2 22 2 19.6Z" />
      <path fill="#fff" d="M6 10.2V18.1H14Z" />
      <path d="M12.6 4.6L19.8 11.8M16 1.6L22.3 8" stroke="#39A4C8" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  app: (
    <>
      <rect x="1.4" y="1.4" width="21.2" height="21.2" rx="5.6" fill="#3876DD" />
      <rect x="5" y="5" width="6" height="6" rx="1.6" fill="#fff" />
      <rect x="13" y="5" width="6" height="6" rx="1.6" fill="#fff" />
      <rect x="5" y="13" width="6" height="6" rx="1.6" fill="#fff" />
      <rect x="13" y="13" width="6" height="6" rx="1.6" fill="#A7CEFF" />
    </>
  ),
  binary: (
    <>
      <rect x="1.6" y="2.6" width="20.8" height="18.8" rx="3.6" fill="#626878" />
      <rect x="5.5" y="5.3" width="6" height="6.2" rx="1.7" fill="#fff" />
      <rect x="7.5" y="7.1" width="2" height="2.6" rx="0.6" fill="#626878" />
      <rect x="13" y="12.5" width="6" height="6.2" rx="1.7" fill="#fff" />
      <rect x="15" y="14.3" width="2" height="2.6" rx="0.6" fill="#626878" />
      <path d="M15.6 6.2V10.5M8.5 13.7V17.8" stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  email: (
    <>
      <rect x="1.3" y="3.9" width="21.4" height="16.2" rx="3.4" fill="#457AD2" />
      <path d="M3.3 6.8L10.5 12.7Q12 14 13.5 12.7L20.7 6.8" stroke="#fff" strokeWidth="2.15" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  calendar: (
    <>
      <rect x="2" y="3" width="20" height="19.5" rx="3.1" fill="#C93C55" />
      <rect x="4.2" y="9" width="15.6" height="11" rx="1.8" fill="#FFEFF1" />
      <path d="M7 2V5M17 2V5" stroke="#91344A" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path fill="#C93C55" d="M6.5 11H10V14.4H6.5ZM12 11H15.5V14.4H12ZM6.5 16H10V18.1H6.5Z" />
    </>
  ),
  contact: (
    <>
      <rect x="0.8" y="3.2" width="22.4" height="17.6" rx="3.4" fill="#228B92" />
      <circle cx="9" cy="9.5" r="3.3" fill="#fff" />
      <path fill="#fff" d="M3.8 17.5C3.8 12 14.2 12 14.2 17.5Z" />
      <path d="M15.1 8.5H19.2M15.1 12.7H18.1" stroke="#fff" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  link: (
    <>
      <path d="M8.5 10.3L5.2 13.6A4.3 4.3 0 1 0 11.3 19.7L14.4 16.6M15.5 13.7L18.8 10.4A4.3 4.3 0 1 0 12.7 4.3L9.6 7.4M9.1 14.9L14.9 9.1" stroke="#2870D9" strokeWidth="3.1" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  lock: (
    <>
      <path d="M6.6 10V7.8A5.4 5.4 0 1 1 17.4 7.8V10" stroke="#8D5C19" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="3" y="8.7" width="18" height="13.5" rx="3.1" fill="#D78622" />
      <circle cx="12" cy="14" r="2.1" fill="#fff" />
      <path d="M12 15V18" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  file: (
    <>
      <path fill="#7C889F" d="M5.5 1.5H14.2L21 8.3V20A2.5 2.5 0 0 1 18.5 22.5H5.5A2.5 2.5 0 0 1 3 20V4A2.5 2.5 0 0 1 5.5 1.5Z" />
      <path fill="#CFD7E5" d="M14 1.5V6.3Q14 8.5 16.2 8.5H21Z" />
      <path d="M7.9 15.5H16.1" stroke="#fff" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
}

type FirstLightFileKind = keyof typeof glyphs

function FirstLightFileIcon({
  kind,
  size = 16,
  label,
  className,
  ...props
}: Omit<React.ComponentProps<"svg">, "children"> & { kind: FirstLightFileKind; size?: number; label?: string }) {
  return (
    <svg
      data-slot="first-light-file-icon"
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
      {glyphs[kind]}
    </svg>
  )
}

export { FirstLightFileIcon, type FirstLightFileKind }
