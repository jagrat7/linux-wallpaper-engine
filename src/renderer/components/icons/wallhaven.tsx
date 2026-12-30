import type { SVGProps } from 'react'

/** The H of wallhaven.cc's favicon, redrawn as lines: the site has it only as a 16 px picture. */
export function WallhavenIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M3.5 12.5C2.5 9 5 6 9.8 6.2 9.5 13 8 20.5 2 21M21.5 3c-4.5 0-6.3 4-6.8 9.5C14.2 17.5 13 21 18 21M9 12.5h5.7" />
    </svg>
  )
}
