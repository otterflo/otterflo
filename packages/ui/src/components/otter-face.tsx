import type * as React from "react"
import { cn } from "cn"
import { paint } from "@otterflo/ui/lib/color-pair"

/*
 * The otter in the water. `OtterLogo` is Otterflo's logo, and `OtterFace` is the otter's face in a
 * circle, which stands for Otterflo's agent where people have their picture. Both draw light and
 * dark by themselves. They have no ids inside, so a page can hold any number of them. Their size is
 * an inline style, so a parent's rule for the icons in it (`[&_svg]:size-4`) can't change it.
 * `OtterAppIcon` (otter-app-icon.tsx) draws the same otter on a light tile.
 */

export type OtterProps = Omit<React.ComponentProps<"svg">, "children"> & {
  /** The side in pixels. */
  size?: number
  /** For screen readers; decorative when left out. */
  label?: string
}

/** A drawing with a label is a picture with a name; without one, screen readers skip it. */
const named = (label: string | undefined) =>
  ({ role: label ? "img" : undefined, "aria-label": label, "aria-hidden": label ? undefined : true }) as const

const WATER = paint({ fill: ["#FFA574", "#FFA574"] })
const FUR = paint({ fill: ["#16306F", "#F8E4D8"] })
const FACE = paint({ fill: ["#FFC09C", "#FFFFFF"] })
const EYE_AND_NOSE = paint({ fill: ["#16306F", "#0B1B45"] })
const MOUTH = paint({ stroke: ["#16306F", "#0B1B45"] })
const CIRCLE = paint({ fill: ["#FFEDE2", "#213A7E"] })

/** What the logo is drawn in: by itself, and on the app icon's light tile, where it stays as it is in light. */
const BY_ITSELF = { fur: FUR, face: FACE, eye: EYE_AND_NOSE }
const ON_TILE = { fur: { fill: "#16306F" }, face: { fill: "#FFC09C" }, eye: { fill: "#16306F" } }

type ShapesProps = {
  /** The ground is light in both modes, as on the app's icon. */
  onTile?: boolean
}

/** The otter with its smile, on a grid of 100 units. The lockup draws it beside the word. */
function OtterShapes({ onTile = false }: ShapesProps) {
  const { fur, face, eye } = onTile ? ON_TILE : BY_ITSELF
  return (
    <g fillRule="evenodd">
      <path {...WATER} d="M93.05 69C84.54 83.97 68.45 94.04 50 94.04C31.12 94.04 14.71 83.49 6.33 67.97C11.67 66.81 17.16 65.91 23.22 65.91C39.84 65.91 52.23 72.75 68.85 72.75C77.69 72.75 85.33 70.81 93.05 69Z" />
      <path {...fur} d="M36.25 30.77C35.26 31.08 34.71 32.13 35.01 33.13C35.32 34.12 36.38 34.68 37.37 34.37C42.6 32.7 49.4 33.4 54.6 36.4C59 38.9 61.4 42.2 60 45.7C58.7 48.9 55.2 49.3 51.8 48.2C48.4 47.1 44.8 47.1 42.8 49.2C41 51.1 41.4 53 42.97 54.27C47.92 58.33 54.25 60.77 61.16 60.77C74.35 60.77 85.84 51.79 89.03 38.99C90.55 32.9 90.4 28.2 88.75 23.2C87.55 19.6 85.55 16.1 84.05 12.95C83.35 11.45 85.15 9.95 86.35 11.05C88.2 12.75 89.9 14.85 91.34 17.05C100.87 31.36 102.23 49.69 95.01 65.28C86.61 67.2 78.43 69.48 68.85 69.48C52.23 69.48 39.84 62.63 23.22 62.63C16.62 62.63 10.7 63.71 4.91 65.01C-0.4 53.6 -1.06 40.17 3.11 28.29C3.98 25.75 4.88 23.18 4.88 20.49C4.87 19.76 4.96 18.98 5.13 18.27C4.23 16.91 4.32 14.89 5.47 13.25C6.56 11.68 8.31 10.91 9.84 11.15C12.56 9.03 15.99 7.84 19.48 7.08C23.13 6.29 26.86 5.95 30.58 5.97C30.22 6.38 29.87 6.79 29.52 7.21C26.25 11.08 21.81 16.34 22.34 21.75C22.55 23.9 23.56 25.9 25.23 27.41C27.09 29.08 29.61 30.02 32.26 30.43C33.58 30.64 34.91 30.72 36.25 30.77Z" />
      <path {...face} d="M31.19 5.97C34.36 6.01 37.5 6.32 40.56 6.92C42.87 7.38 45.15 8.02 46.94 9.35C48.82 10.75 49.94 12.76 50.62 14.87C52.36 20.3 50.36 23.97 45.7 26.88C42.83 28.67 39.55 29.76 36.25 30.77C35.3 31 34.4 31.12 33.45 31.09C30.4 30.78 27.22 29.87 24.9 27.77C23.15 26.19 22.07 24.09 21.85 21.8C21.3 16.2 25.75 10.89 29.14 6.89L29.92 5.97H31.19Z" />
      <path {...eye} d="M50.57 12.99C49.85 14.6 47.55 15.15 45.44 14.21C43.33 13.27 42.2 11.2 42.92 9.58C43.63 7.97 45.93 7.42 48.04 8.36C50.15 9.31 51.28 11.38 50.57 12.99Z" />
      <path {...eye} d="M37.66 13.84C37.88 15.11 37.03 16.32 35.76 16.54C34.49 16.76 33.28 15.92 33.06 14.65C32.83 13.38 33.68 12.17 34.95 11.94C36.22 11.72 37.43 12.57 37.66 13.84Z" />
      <path {...eye} d="M49.36 17.93C49.68 18.23 49.7 18.72 49.4 19.04C47.58 20.99 44.66 21.61 41.57 20.74C41.15 20.62 40.91 20.19 41.02 19.77C41.14 19.35 41.58 19.11 41.99 19.23C44.55 19.95 46.86 19.45 48.25 17.97C48.55 17.65 49.04 17.63 49.36 17.93Z" />
    </g>
  )
}

/** The same otter for small sizes: a bigger eye, and no smile. */
function SmallOtterShapes({ onTile = false }: ShapesProps) {
  const { fur, face, eye } = onTile ? ON_TILE : BY_ITSELF
  return (
    <g fillRule="evenodd">
      <path {...WATER} d="M89.61 74.11C80.61 86.18 66.21 93.95 50 93.95C31.92 93.95 16.1 84.28 7.48 69.79C11.85 68.88 16.37 68.26 21.23 68.26C39.3 68.26 52.77 76.79 70.83 76.79C77.57 76.79 83.67 75.6 89.61 74.11Z" />
      <path {...fur} d="M40.68 31.28 41.05 31.25C39.68 31.81 39.03 33.37 39.59 34.74C40.15 36.11 41.71 36.76 43.08 36.2C48.4 34.2 55 34.8 60 37.8C64.6 40.6 66.6 44.4 64.6 48C62.8 51.2 58.8 51.2 55.4 50C52 48.8 48.2 48.8 48.2 51.7C48.2 54.04 50.75 55.2 53.17 55.86C56.69 56.82 60.24 57.85 63.89 57.85C67.97 57.85 71.95 56.65 75.4 54.47C79.13 52.12 82.07 48.74 84.32 44.95C86.77 40.84 88.39 36.24 88.39 31.46C88.39 28.4 88.35 24.8 87.35 21.3C86.6 18.7 85.5 16.5 84.75 14.95C83.8 12.95 86.3 11.3 87.75 12.75C90 15 92 17.9 93.64 20.91C101.55 35.25 101.55 53.01 93.88 67.44C86.57 69.41 79.2 71.24 70.83 71.24C52.77 71.24 39.3 62.71 21.23 62.71C15.39 62.71 10.04 63.6 4.85 64.81C0.67 55.75 -0.59 45.46 1.17 35.65C1.96 31.1 1.76 26.45 1.76 21.84C1.75 20.73 1.93 19.58 2.26 18.53C1.08 17 1.07 14.65 2.38 12.78C3.81 10.75 6.31 9.98 8.24 10.91C13.88 7.16 23 6.02 29.67 6.05C29.29 6.5 28.91 6.95 28.53 7.4C26.47 9.88 24.42 12.38 22.83 15.11C21.35 17.66 20.3 20.44 20.73 23.21C21.11 25.61 22.59 27.72 24.73 29.2C26.93 30.72 29.68 31.49 32.52 31.69C35.23 31.88 37.96 31.55 40.68 31.28Z" />
      <path {...face} d="M30.35 6.05C33.79 6.1 37.2 6.43 40.53 7.09C43.04 7.59 45.52 8.29 47.47 9.73C49.51 11.26 50.72 13.43 51.46 15.73C52.21 18.06 52.48 20.57 51.56 22.92C49.92 27.09 45.01 29.72 41.05 31.25C39.8 31.75 38.5 32.05 37 32.13C35.26 32.26 33.86 32.28 32.48 32.19C29.39 31.97 26.62 31.11 24.45 29.61C22.15 28.02 20.64 25.78 20.24 23.28C19.83 20.66 20.62 17.93 22.4 14.86C23.76 12.53 25.2 10.62 28.15 7.09L29.03 6.05H30.35Z" />
      <path {...eye} d="M51.63 14.86C50.61 17.16 47.41 17.97 44.49 16.66C41.56 15.36 40.02 12.45 41.05 10.15C42.07 7.86 45.27 7.05 48.19 8.35C51.11 9.65 52.65 12.57 51.63 14.86Z" />
      <path {...eye} d="M36.71 17.17C37.12 19.45 35.59 21.62 33.31 22.02C31.03 22.43 28.86 20.9 28.46 18.62C28.06 16.34 29.58 14.17 31.86 13.77C34.14 13.37 36.31 14.89 36.71 17.17Z" />
    </g>
  )
}

/** From this size on, the smile is large enough to see. */
const SMILE_FROM = 40

/** The logo: the otter floating on its back. In the left menu it is 30px. */
function OtterLogo({ size = 30, label, className, style, ...props }: OtterProps) {
  const smiles = size >= SMILE_FROM
  return (
    <svg
      viewBox={smiles ? "-1.6 -1.6 103.2 103.2" : "-0.6 -0.6 101.2 101.2"}
      fill="none"
      {...named(label)}
      data-slot="otter-logo"
      className={cn("shrink-0", className)}
      style={{ width: size, height: size, ...style }}
      {...props}
    >
      {smiles ? <OtterShapes /> : <SmallOtterShapes />}
    </svg>
  )
}

/** The agent's picture, round like a person's: 28px beside what it changed. */
function OtterFace({ size = 28, label, className, style, ...props }: OtterProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      {...named(label)}
      data-slot="otter-face"
      className={cn("shrink-0", className)}
      style={{ width: size, height: size, ...style }}
      {...props}
    >
      <circle {...CIRCLE} cx="16" cy="16" r="16" />
      <path {...WATER} d="M2.62 24.77C4.1 24.42 5.7 24.3 7.4 24.3C12.2 24.3 15.6 26.15 20.4 26.15C23.6 26.15 26.3 25.6 28.97 25.36A16 16 0 0 1 2.62 24.77Z" />
      <g transform="translate(1.907 4.058) scale(0.272)">
        <path {...FUR} d="M64.091 4.583C62.866 4.476 61.637 4.401 60.406 4.348C53.404 13.049 43.773 24.761 45.024 36.704C45.5 41.246 47.555 45.486 50.914 48.731C55.856 53.506 62.735 55.465 69.337 56.654C70.031 56.435 70.724 56.214 71.414 55.988C70.81 57.27 70.333 58.586 70.4 60C70.513 62.381 72.097 64.326 73.8 66C74.716 66.901 75.676 67.755 76.642 68.602C78.348 70.098 77.435 72.928 75.177 73.145C72.86 73.369 70.476 73.5 68 73.5C51.247 73.5 38.753 67.5 22 67.5C16.077 67.5 10.686 68.25 5.461 69.234C0.273 58.437 6.005 46.077 6.005 34.147C5.986 33.098 6.044 32.017 6.249 30.987C4.353 29.761 3.1 27.627 3.1 25.2C3.1 20.648 7.505 17.303 11.835 18.554C17.402 11.612 26.384 8.194 34.824 6.34C44.039 4.316 54.627 3.697 64.091 4.583Z" />
        <path {...FACE} d="M67.922 57.095C61.391 55.903 54.602 53.934 49.714 49.211C46.355 45.966 44.3 41.726 43.824 37.184C42.635 25.83 51.173 14.935 57.811 6.576C58.411 5.82 59.014 5.063 59.622 4.31C65.435 4.522 71.205 5.225 76.845 6.469C81.453 7.486 86.029 8.898 89.622 11.754C93.404 14.761 95.677 19.024 97.078 23.505C98.506 28.071 99.047 32.951 97.396 37.52C95.694 42.228 91.907 45.949 87.54 48.806C81.605 52.69 74.764 54.971 67.922 57.095Z" />
        <path {...EYE_AND_NOSE} d="M97.592 20.771C95.705 25.009 89.881 26.532 84.583 24.174C79.286 21.815 76.521 16.467 78.408 12.229C80.295 7.991 86.119 6.468 91.417 8.826C96.714 11.185 99.479 16.533 97.592 20.771Z" />
        <path {...EYE_AND_NOSE} d="M70 25C70 29.142 66.642 32.5 62.5 32.5C58.358 32.5 55 29.142 55 25C55 20.858 58.358 17.5 62.5 17.5C66.642 17.5 70 20.858 70 25Z" />
        <path {...MOUTH} d="M75.5 41.5C81 45 89 43.5 92 36.5" strokeWidth="4.8" strokeLinecap="round" />
      </g>
    </svg>
  )
}

export { named, OtterFace, OtterLogo, OtterShapes, SmallOtterShapes }
