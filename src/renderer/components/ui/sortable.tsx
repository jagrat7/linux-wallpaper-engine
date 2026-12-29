'use client'

import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  restrictToHorizontalAxis,
  restrictToParentElement,
  restrictToVerticalAxis,
} from '@dnd-kit/modifiers'
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Slot } from '@radix-ui/react-slot'
import * as React from 'react'

import { cn } from '@/lib/utils'

// A list whose items drag into a new order. Built on dnd-kit, the way shadcn's own blocks do
// drag. An item moves by its SortableHandle: with a pointer, or from the keyboard (space to
// pick up, arrow keys to move, space to drop). In a grid a finger holds an item to drag it, so
// a swipe over the items can still scroll them.

const strategies = {
  vertical: verticalListSortingStrategy,
  horizontal: horizontalListSortingStrategy,
  grid: rectSortingStrategy,
}

const modifiers = {
  vertical: [restrictToVerticalAxis, restrictToParentElement],
  horizontal: [restrictToHorizontalAxis, restrictToParentElement],
  grid: [restrictToParentElement],
}

/** The item under the pointer, or the nearest one when there is none, as from the keyboard. */
const underPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.length > 0 ? hits : closestCenter(args)
}

function Sortable({
  value,
  onValueChange,
  orientation = 'vertical',
  className,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  /** The items' ids, in order. Each SortableItem's `value` is one of them. */
  value: string[]
  onValueChange: (value: string[]) => void
  /** `grid` lets items wrap and move in both directions. */
  orientation?: 'vertical' | 'horizontal' | 'grid'
}) {
  // Fixed ids, so the server and the browser agree on dnd-kit's ARIA attributes.
  const id = React.useId()
  const pointer = useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  const mouse = useSensor(MouseSensor, { activationConstraint: { distance: 6 } })
  const touch = useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } })
  const sensors = useSensors(
    ...(orientation === 'grid' ? [mouse, touch] : [pointer]),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Tab'] },
    }),
  )

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const from = value.indexOf(String(active.id))
    const to = value.indexOf(String(over.id))
    if (from >= 0 && to >= 0) onValueChange(arrayMove(value, from, to))
  }

  return (
    <DndContext
      id={id}
      sensors={sensors}
      collisionDetection={orientation === 'grid' ? underPointer : closestCenter}
      modifiers={modifiers[orientation]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={value} strategy={strategies[orientation]}>
        <div
          data-slot="sortable"
          data-orientation={orientation}
          className={cn('flex data-[orientation=vertical]:flex-col', className)}
          {...props}
        >
          {children}
        </div>
      </SortableContext>
    </DndContext>
  )
}

type Handle = Pick<
  ReturnType<typeof useSortable>,
  'attributes' | 'listeners' | 'setActivatorNodeRef'
>

const SortableItemContext = React.createContext<Handle | null>(null)

function SortableItem({
  value,
  className,
  style,
  ...props
}: React.ComponentProps<'div'> & { value: string }) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: value })
  const handle = React.useMemo(
    () => ({ attributes, listeners, setActivatorNodeRef }),
    [attributes, listeners, setActivatorNodeRef],
  )

  return (
    <SortableItemContext value={handle}>
      <div
        ref={setNodeRef}
        data-slot="sortable-item"
        data-dragging={isDragging || undefined}
        className={cn('relative data-dragging:z-10 data-dragging:opacity-70', className)}
        style={{ transform: CSS.Translate.toString(transform), transition, ...style }}
        {...props}
      />
    </SortableItemContext>
  )
}

function SortableHandle({
  className,
  children,
  asChild,
  ...props
}: React.ComponentProps<'button'> & {
  /** Make the one child the handle, so a whole button (a tile, a chip) can be dragged. */
  asChild?: boolean
}) {
  const handle = React.use(SortableItemContext)
  if (!handle) throw new Error('SortableHandle must be inside a SortableItem')
  const { attributes, listeners, setActivatorNodeRef } = handle
  const Comp = asChild ? Slot : 'button'

  return (
    <Comp
      type="button"
      ref={setActivatorNodeRef}
      data-slot="sortable-handle"
      className={
        asChild
          ? cn('touch-none', className)
          : cn(
              "text-muted-foreground hover:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm border border-transparent transition-colors outline-none focus-visible:ring-1 active:cursor-grabbing [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-3.5",
              className,
            )
      }
      {...attributes}
      {...listeners}
      {...props}
    >
      {children ?? (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="9" cy="5" r="1.5" />
          <circle cx="9" cy="12" r="1.5" />
          <circle cx="9" cy="19" r="1.5" />
          <circle cx="15" cy="5" r="1.5" />
          <circle cx="15" cy="12" r="1.5" />
          <circle cx="15" cy="19" r="1.5" />
        </svg>
      )}
    </Comp>
  )
}

export { Sortable, SortableItem, SortableHandle }
