import type { SVGProps } from 'react'

/** The mug with an N in bjarneo's profile picture. */
export function BjarneoIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M2.5 4h14v12a4 4 0 0 1-4 4h-6a4 4 0 0 1-4-4ZM16.5 8H18a3.5 3.5 0 0 1 0 7h-1.5M7 15.5v-7l5 7v-7" />
    </svg>
  )
}
