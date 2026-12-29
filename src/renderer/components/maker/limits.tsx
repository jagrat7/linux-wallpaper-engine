/** What can't be edited of a layer or effect, above its settings. */
export function Limits({ limits }: { limits?: readonly string[] }) {
  if (!limits) return null
  return (
    <ul
      aria-label="Can’t be edited"
      className="bg-muted/60 text-muted-foreground mb-2 space-y-1 rounded-md px-2.5 py-2 text-xs"
    >
      {limits.map((limit) => (
        <li key={limit}>{limit}</li>
      ))}
    </ul>
  )
}
