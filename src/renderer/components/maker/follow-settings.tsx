import { use } from 'react'
import { Button } from '@/components/ui/button'
import { canFollow, setFollower } from '@/lib/maker-paths'
import { PathContext, pathUser, type PathUserProps } from './path-context'
import { PathCoords } from './path-coords'
import { PathProgress } from './path-progress'
import { PathSelect } from './path-select'
import { SwitchRow } from './switch-row'

/** Moves a layer along a path, at a distance from it if wanted. */
export function FollowSettings(props: PathUserProps) {
  const { layer, change } = props
  const { edit } = use(PathContext)
  const { paths, update } = pathUser(props)
  const { follow } = layer
  if (props.document.space || (!paths.length && !follow) || layer.locked) return null
  if (!canFollow(layer) && !follow)
    return (
      <p className="text-muted-foreground p-1 text-xs">
        Detach the parent or position animation, script or binding to follow a path.
      </p>
    )
  const patch = (fields: Partial<typeof follow & object>, group?: string) =>
    update(
      (item) => (item.follow ? { ...item, follow: { ...item.follow, ...fields } } : item),
      group,
    )
  return (
    <section className="border-border/60 my-2 space-y-1 border-y py-2" aria-label="Path following">
      <PathSelect
        label="Follow path"
        paths={paths}
        source={follow?.source}
        onChange={(source) => change((current) => setFollower(current, layer.id, source))}
      />
      {follow && (
        <>
          <PathProgress
            layer={layer}
            property="pathprogress"
            value={follow.progress}
            onChange={(progress) => patch({ progress }, 'progress:' + layer.id)}
            update={update}
          />
          <SwitchRow
            label="Align to path"
            checked={follow.align}
            onChange={(align) => patch({ align })}
          />
          <PathCoords
            label="Offset"
            value={follow.offset ?? [0, 0]}
            set={(offset) =>
              patch({ offset: offset[0] || offset[1] ? offset : undefined }, 'offset:' + layer.id)
            }
          />
          <Button size="xs" variant="outline" onClick={() => edit(follow.source)}>
            Edit source path
          </Button>
        </>
      )}
    </section>
  )
}
