/** A section title with an optional count beside it, such as how many layers there are. */
export function SectionHeading({ title, count }: { title: string; count?: number }) {
  return (
    <>
      {title}
      {count !== undefined && (
        <span className="bg-muted text-muted-foreground rounded-full px-1.5 text-[10px] font-medium tabular-nums">
          {count}
        </span>
      )}
    </>
  )
}
