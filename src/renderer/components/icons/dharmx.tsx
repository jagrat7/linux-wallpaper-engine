import type { SVGProps } from 'react'

/** The cat on the water in dharmx's profile picture. */
export function DharmxIcon(props: SVGProps<SVGSVGElement>) {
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
      <path d="M5.5 11V3l4 2.8h5l4-2.8v8c0 3.3-2.9 5.5-6.5 5.5S5.5 14.3 5.5 11ZM9.7 10.5v.6M14.3 10.5v.6M2 21c1.7-1.3 3.3-1.3 5 0s3.3 1.3 5 0 3.3-1.3 5 0 3.3 1.3 5 0" />
    </svg>
  )
}
