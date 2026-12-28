import { useState } from 'react'
import {
  ChartNoAxesCombined,
  ChevronDown,
  Eye,
  Grid3X3,
  Maximize,
  Monitor,
  MousePointer2,
  Move,
  RotateCw,
  Scaling,
  Smartphone,
  SquareDashed,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { CanvasTool } from '@/lib/maker-layers'

const tools = [
  ['select', MousePointer2, 'Select', 'V'],
  ['move', Move, 'Move', 'W'],
  ['rotate', RotateCw, 'Rotate', 'E'],
  ['scale', Scaling, 'Scale', 'R'],
] as const

const sizes = [
  { label: 'Canvas', ratio: 0 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:10', ratio: 16 / 10 },
  { label: '16:9', ratio: 16 / 9 },
  { label: '21:9', ratio: 21 / 9 },
  { label: 'Phone (9:16)', ratio: 9 / 16 },
]

/** Viewing options never change the scene's saved resolution, camera or effects. */
export function useEditorView() {
  const [tool, setTool] = useState<CanvasTool>('move')
  const [grid, setGrid] = useState(false)
  const [box, setBox] = useState(true)
  const [stats, setStats] = useState(false)
  const [clean, setClean] = useState(false)
  const [ratio, setRatio] = useState(0)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const fit = () => setView({ zoom: 1, x: 0, y: 0 })
  const crop = (ratio: number) => {
    setRatio(ratio)
    fit()
  }
  const zoomBy = (factor: number, x = 0, y = 0) =>
    setView((current) => {
      const zoom = Math.max(1, Math.min(8, current.zoom * factor))
      const scale = zoom / current.zoom
      const clamp = (v: number) => Math.min((zoom - 1) / 2, Math.max((1 - zoom) / 2, v))
      return { zoom, x: clamp(x - (x - current.x) * scale), y: clamp(y - (y - current.y) * scale) }
    })
  return {
    tool,
    setTool,
    grid,
    setGrid,
    box,
    setBox,
    stats,
    setStats,
    clean,
    setClean,
    ratio,
    crop,
    view,
    setView,
    fit,
    zoomBy,
  }
}

export type EditorView = ReturnType<typeof useEditorView>

const divider = <span aria-hidden className="bg-border mx-1 h-4 w-px shrink-0" />

/** Transform, inspection and aspect-ratio tools shared by the still and live canvases. */
export function PreviewTools({ controls }: { controls: EditorView }) {
  const {
    tool,
    setTool,
    grid,
    setGrid,
    box,
    setBox,
    stats,
    setStats,
    clean,
    setClean,
    ratio,
    crop,
    view,
    fit,
    zoomBy,
  } = controls
  const size = sizes.find((item) => item.ratio === ratio) ?? sizes[0]
  return (
    <div
      role="group"
      aria-label="Preview tools"
      className="border-border/65 flex h-10 shrink-0 items-center gap-0.5 border-b px-3 [&_button]:shrink-0"
    >
      {tools.map(([id, Icon, label, key]) => (
        <IconButton
          key={id}
          size="sm"
          pressed={tool === id && !clean}
          className="aria-pressed:bg-primary/10"
          icon={Icon}
          aria-label={label}
          title={`${label} (${key})`}
          onClick={() => {
            setClean(false)
            setTool(id)
          }}
        />
      ))}
      {divider}
      <IconButton
        size="sm"
        icon={Maximize}
        title="Reset camera (Home)"
        aria-label="Reset camera"
        onClick={fit}
      />
      <IconButton
        size="sm"
        icon={ZoomOut}
        title="Zoom out"
        aria-label="Zoom out"
        disabled={view.zoom <= 1}
        onClick={() => zoomBy(1 / 1.2)}
      />
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground w-11 text-xs tabular-nums"
        title="Fit to window"
        aria-label="Fit to window"
        onClick={fit}
      >
        {Math.round(view.zoom * 100)}%
      </button>
      <IconButton
        size="sm"
        icon={ZoomIn}
        title="Zoom in"
        aria-label="Zoom in"
        disabled={view.zoom >= 8}
        onClick={() => zoomBy(1.2)}
      />
      {divider}
      <IconButton
        size="sm"
        pressed={grid}
        className="aria-pressed:bg-primary/10"
        icon={Grid3X3}
        title="Show grid (G)"
        aria-label="Show grid"
        onClick={() => setGrid(!grid)}
      />
      <IconButton
        size="sm"
        pressed={box}
        className="aria-pressed:bg-primary/10"
        icon={SquareDashed}
        title="Show selection box (B)"
        aria-label="Show selection box"
        onClick={() => setBox(!box)}
      />
      <IconButton
        size="sm"
        pressed={stats}
        className="aria-pressed:bg-primary/10"
        icon={ChartNoAxesCombined}
        title="Debug statistics"
        aria-label="Debug statistics"
        onClick={() => setStats(!stats)}
      />
      <div className="ml-auto flex items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="xs" aria-label={`Preview aspect ratio, ${size.label}`}>
              {ratio === 9 / 16 ? <Smartphone /> : <Monitor />}
              {size.label}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={String(ratio)}
              onValueChange={(value) => crop(Number(value))}
            >
              {sizes.map((item) => (
                <DropdownMenuRadioItem key={item.label} value={String(item.ratio)}>
                  {item.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {divider}
        <Button
          size="xs"
          variant={clean ? 'secondary' : 'ghost'}
          aria-pressed={clean}
          onClick={() => setClean(!clean)}
          title="Toggle clean preview (P)"
        >
          <Eye />
          {clean ? 'Exit preview' : 'Preview'}
        </Button>
      </div>
    </div>
  )
}
