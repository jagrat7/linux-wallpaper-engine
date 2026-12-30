import { useState, type ReactNode } from 'react'
import { ContextMenu as Menu } from 'radix-ui'
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Crosshair,
  Layers,
  Lock,
  RotateCcw,
  RotateCw,
  Trash2,
  Unlock,
} from 'lucide-react'
import {
  isMakerLayerTurnable,
  makerLayerEffects,
  nextMakerId,
  takesMakerEffects,
  type MakerDocument,
  type MakerEffectInstance,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import { canFollow, setFollower } from '@/lib/maker-paths'
import { useCanDrawSpace } from '@/hooks/use-can-draw-space'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  changeLayer,
  canContain,
  layerGroup,
  layerLabel,
  layerCovers,
  layerLocked,
  layerReplacing,
  removeLayer,
  canGroup,
  groupsFor,
  needsSpace,
  setLayerGroup,
} from '@/lib/maker'
import {
  canTransform,
  centerLayer,
  duplicateLayer,
  layerRotation,
  layerSiblings,
  moveInStack,
  pasteEffects,
  pasteTransform,
  rotateLayer,
} from '@/lib/maker-layers'

const MENU =
  'bg-popover text-popover-foreground scrollbar-styled z-50 min-w-48 max-h-(--radix-context-menu-content-available-height) overflow-y-auto rounded-md border p-1 shadow-lg'
const ITEM =
  'group/item focus:bg-accent focus:text-accent-foreground data-[state=open]:bg-accent flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0'
const RULE = 'bg-border -mx-1 my-1 h-px'

/** One clipboard per project. The rows, menu and keyboard use the same selection rules. */
export function useLayerActions(
  document: MakerDocument,
  change: MakerChange,
  pick: (id: number) => void,
) {
  const [transform, copyTransform] = useState<MakerLayer>()
  const [effects, copyEffects] = useState<MakerEffectInstance[]>([])
  const duplicate = (layer: MakerLayer) => {
    const id = nextMakerId(document)
    change((current) => duplicateLayer(current, layer.id))
    pick(id)
  }
  const remove = (layer: MakerLayer) => {
    const next = layerReplacing(document, layer.id)
    change((current) => removeLayer(current, layer.id), { removed: layerLabel(layer) })
    if (next) pick(next.id)
  }
  const lock = (layer: MakerLayer) =>
    change((current) =>
      changeLayer(current, layer.id, (item) => ({ ...item, locked: !item.locked })),
    )
  return { transform, copyTransform, effects, copyEffects, duplicate, remove, lock }
}

export type LayerActions = ReturnType<typeof useLayerActions>

/** Layer commands from the list, also available with the keyboard's context menu key. */
export function LayerMenu({
  document,
  layer,
  change,
  actions,
  onPick,
  children,
}: {
  document: MakerDocument
  layer: MakerLayer
  change: MakerChange
  actions: LayerActions
  onPick: () => void
  children: ReactNode
}) {
  const siblings = layerSiblings(document, layer)
  const groups = groupsFor(document, layer)
  const paths = document.layers.filter((item) => item.kind === 'path')
  const canDrawSpace = useCanDrawSpace()
  const groupable = canGroup(document, layer) && (canDrawSpace || !needsSpace(layer))
  const locked = layerLocked(document, layer)
  const turn = canTransform(document, layer, 'rotate')
  const rotate = (delta: number) =>
    change((current) => rotateLayer(current, layer, layerRotation(layer) + delta))
  const move = (index: number) => change((current) => moveInStack(current, layer, index))
  const { transform, effects } = actions
  const own = makerLayerEffects(layer)

  return (
    <Menu.Root
      onOpenChange={(open) => {
        if (open) onPick()
      }}
    >
      <Menu.Trigger asChild>
        <div>{children}</div>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className={MENU} collisionPadding={8}>
          {layer.kind !== 'sound' && !layerCovers(layer) && (
            <>
              <Menu.Item
                className={ITEM}
                disabled={!canTransform(document, layer, 'move')}
                onSelect={() => change((current) => centerLayer(current, layer))}
              >
                <Crosshair />
                Center
              </Menu.Item>
              <Menu.Item className={ITEM} disabled={!turn} onSelect={() => rotate(90)}>
                <RotateCw />
                Rotate clockwise
              </Menu.Item>
              <Menu.Item className={ITEM} disabled={!turn} onSelect={() => rotate(-90)}>
                <RotateCcw />
                Rotate counterclockwise
              </Menu.Item>
              <Menu.Separator className={RULE} />
              <Menu.Item className={ITEM} onSelect={() => actions.copyTransform(layer)}>
                <Copy />
                Copy transforms
              </Menu.Item>
              <Menu.Item
                className={ITEM}
                disabled={!canTransform(document, layer, 'move') || !transform}
                onSelect={() =>
                  transform && change((current) => pasteTransform(current, layer, transform))
                }
              >
                <ClipboardPaste />
                Paste transforms
              </Menu.Item>
              <Menu.Item className={ITEM} onSelect={() => actions.lock(layer)}>
                {layer.locked ? (
                  <>
                    <Unlock />
                    Unlock
                  </>
                ) : (
                  <>
                    <Lock />
                    Lock
                  </>
                )}
              </Menu.Item>
              <Menu.Separator className={RULE} />
            </>
          )}
          <Menu.Sub>
            <Menu.SubTrigger className={ITEM}>
              <Layers />
              Hierarchy <ChevronRight className="ml-auto" />
            </Menu.SubTrigger>
            <Menu.Portal>
              <Menu.SubContent className={MENU} collisionPadding={8}>
                <Menu.Item
                  className={ITEM}
                  disabled={siblings[0]?.id === layer.id}
                  onSelect={() => move(0)}
                >
                  <ArrowUpToLine />
                  Move to top
                </Menu.Item>
                <Menu.Item
                  className={ITEM}
                  disabled={siblings.at(-1)?.id === layer.id}
                  onSelect={() => move(siblings.length - 1)}
                >
                  <ArrowDownToLine />
                  Move to bottom
                </Menu.Item>
                {siblings.length > 2 && (
                  <Menu.Sub>
                    <Menu.SubTrigger className={ITEM}>
                      Move to index <ChevronRight className="ml-auto" />
                    </Menu.SubTrigger>
                    <Menu.Portal>
                      <Menu.SubContent className={MENU}>
                        {siblings.map((item, index) => (
                          <Menu.Item
                            className={ITEM}
                            key={item.id}
                            disabled={item.id === layer.id}
                            onSelect={() => move(index)}
                          >
                            {index + 1}{' '}
                            <span className="max-w-40 truncate">{layerLabel(item)}</span>
                          </Menu.Item>
                        ))}
                      </Menu.SubContent>
                    </Menu.Portal>
                  </Menu.Sub>
                )}
                {isMakerLayerTurnable(layer) && paths.length > 0 && (
                  <Menu.Sub>
                    <Menu.SubTrigger
                      className={ITEM}
                      disabled={locked || !!document.space || !canFollow(layer)}
                    >
                      Path following <ChevronRight className="ml-auto" />
                    </Menu.SubTrigger>
                    <Menu.Portal>
                      <Menu.SubContent className={MENU}>
                        {[undefined, ...paths].map((path) => (
                          <Menu.Item
                            className={ITEM}
                            key={path?.id ?? 'none'}
                            onSelect={() =>
                              change((current) => setFollower(current, layer.id, path?.id))
                            }
                          >
                            {layer.follow?.source === path?.id ? (
                              <Check />
                            ) : (
                              <span className="size-4" />
                            )}
                            <span className="max-w-44 truncate">
                              {path ? layerLabel(path) : 'None'}
                            </span>
                          </Menu.Item>
                        ))}
                      </Menu.SubContent>
                    </Menu.Portal>
                  </Menu.Sub>
                )}
                {groupable && groups.length > 0 && (
                  <>
                    <Menu.Separator className={RULE} />
                    <Menu.Label className="text-muted-foreground px-2 py-1 text-xs">
                      Parent
                    </Menu.Label>
                    {[undefined, ...groups].map((parent) => (
                      <Menu.Item
                        key={parent?.id ?? 'root'}
                        className={ITEM}
                        disabled={
                          locked ||
                          ('follow' in layer && !!layer.follow) ||
                          !!parent?.locked ||
                          !canContain(document, parent?.id, layer.id)
                        }
                        onSelect={() =>
                          change((current) => setLayerGroup(current, layer.id, parent?.id))
                        }
                      >
                        {layerGroup(layer) === parent?.id ? <Check /> : <span className="size-4" />}
                        <span className="max-w-44 truncate">
                          {parent ? layerLabel(parent) : 'None'}
                        </span>
                      </Menu.Item>
                    ))}
                  </>
                )}
              </Menu.SubContent>
            </Menu.Portal>
          </Menu.Sub>
          {takesMakerEffects(layer) && (
            <>
              <Menu.Separator className={RULE} />
              <Menu.Item
                className={ITEM}
                disabled={!own.length}
                onSelect={() => actions.copyEffects(own)}
              >
                <Copy />
                Copy all effects
              </Menu.Item>
              <Menu.Item
                className={ITEM}
                disabled={!effects.length}
                onSelect={() => change((current) => pasteEffects(current, layer.id, effects))}
              >
                <ClipboardPaste />
                Paste effects
              </Menu.Item>
            </>
          )}
          <Menu.Separator className={RULE} />
          <Menu.Item className={ITEM} onSelect={() => actions.duplicate(layer)}>
            <CopyPlus />
            Duplicate{' '}
            <span className="text-muted-foreground group-focus/item:text-accent-foreground ml-auto text-xs">
              Ctrl+D
            </span>
          </Menu.Item>
          <Menu.Item className={ITEM} onSelect={() => actions.remove(layer)}>
            <Trash2 />
            Remove
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
