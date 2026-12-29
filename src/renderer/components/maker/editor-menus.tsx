import { useAtomSet } from '@effect/atom-react'
import { useNavigate } from '@tanstack/react-router'
import {
  BookOpen,
  Clapperboard,
  CopyPlus,
  FileOutput,
  Files,
  FolderOpen,
  Folder,
  Plus,
  Redo2,
  Save,
  Settings2,
  Trash2,
  Undo2,
} from 'lucide-react'
import type { MakerLayer, MakerProject } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { useMakerEditor } from '@/hooks/use-maker-editor'
import { isElectronRenderer } from '@/lib/platform'
import { rpcMutation } from '@/lib/rpc'
import type { AddAsset } from './asset-browser'
import { DOCKS, type Dock } from './editor-dock'
import type { LayerActions } from './layer-menu'
import type { EditorView } from './preview-tools'
import type { ProjectOperation } from './project-dialog'

const openExternalAtom = rpcMutation('window.openExternal')

/** The editor menus share commands with the toolbar and layer list. */
export function EditorMenus({
  cameras,
  project,
  projects,
  editor,
  view,
  actions,
  selected,
  open,
  renderVideo,
  openWallpaper,
  remove,
  save,
  browse,
  add,
  dock,
  onDock,
  stacked,
  onStacked,
  canSplit,
}: {
  /** The renderer sees a scene through camera layers. */
  cameras: boolean
  project: MakerProject
  projects: MakerProject[]
  editor: ReturnType<typeof useMakerEditor>
  view: EditorView
  actions: LayerActions
  selected: MakerLayer | null
  open: (kind: ProjectOperation['kind']) => void
  renderVideo: () => void
  /** Copies a wallpaper made elsewhere into a project. */
  openWallpaper: () => void
  remove: () => void
  save: () => void
  browse: () => void
  add: AddAsset
  dock: Dock | null
  onDock: (dock: Dock | null) => void
  stacked: boolean
  onStacked: (value: boolean) => void
  canSplit: boolean
}) {
  const navigate = useNavigate()
  const openExternal = useAtomSet(openExternalAtom)
  const recent = projects
    .filter(({ id }) => id !== project.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 10)
  const all = () => void navigate({ to: '/create' })
  return (
    <div className="flex items-center">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="xs" variant="ghost">
            File
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => open('new')}>
            <Plus />
            New scene<DropdownMenuShortcut>Ctrl+N</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={all}>
            <FolderOpen />
            Open project<DropdownMenuShortcut>Ctrl+O</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem inset onSelect={openWallpaper}>
            Open an installed wallpaper…
          </DropdownMenuItem>
          {recent.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger inset>Open recent</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {recent.map(({ id, document }) => (
                  <DropdownMenuItem
                    key={id}
                    onSelect={() => void navigate({ to: '/create/editor', search: { id } })}
                  >
                    <span className="max-w-56 truncate">{document.title}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={save}>
            <Save />
            Save<DropdownMenuShortcut>Ctrl+S</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open('copy')}>
            <Files />
            Save as…<DropdownMenuShortcut>Ctrl+Shift+S</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open('export')}>
            <FileOutput />
            Export for Wallpaper Engine…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={renderVideo}>
            <Clapperboard />
            Render video…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open('settings')}>
            <Settings2 />
            Project settings
          </DropdownMenuItem>
          {isElectronRenderer() && (
            <DropdownMenuItem
              onSelect={() =>
                openExternal({
                  url: 'file://' + project.path.split('/').map(encodeURIComponent).join('/'),
                })
              }
            >
              <Folder />
              Open project folder
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}>
            <Trash2 />
            Delete project…
          </DropdownMenuItem>
          <DropdownMenuItem inset onSelect={all}>
            Close editor
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="xs" variant="ghost">
            Edit
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem disabled={!editor.canUndo} onSelect={editor.undo}>
            <Undo2 />
            Undo<DropdownMenuShortcut>Ctrl+Z</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!editor.canRedo} onSelect={editor.redo}>
            <Redo2 />
            Redo<DropdownMenuShortcut>Ctrl+Y</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={browse}>
            <Plus />
            Add asset…
          </DropdownMenuItem>
          <DropdownMenuItem inset onSelect={() => add('image')}>
            Import image…
          </DropdownMenuItem>
          <DropdownMenuItem inset onSelect={() => add('model')}>
            Import model…
          </DropdownMenuItem>
          <DropdownMenuItem inset onSelect={() => add('video')}>
            Import video…
          </DropdownMenuItem>
          <DropdownMenuItem inset onSelect={() => add('sound')}>
            Import sound…
          </DropdownMenuItem>
          <DropdownMenuItem inset onSelect={() => add('light')}>
            Add light
          </DropdownMenuItem>
          {cameras && (
            <DropdownMenuItem inset onSelect={() => add('camera')}>
              Add camera
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!selected}
            onSelect={() => selected && actions.duplicate(selected)}
          >
            <CopyPlus />
            Duplicate layer<DropdownMenuShortcut>Ctrl+D</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!selected}
            onSelect={() => selected && actions.remove(selected)}
          >
            <Trash2 />
            Remove layer<DropdownMenuShortcut>Del</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="xs" variant="ghost">
            View
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem inset onSelect={view.fit}>
            Reset camera<DropdownMenuShortcut>Home</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuCheckboxItem checked={view.grid} onCheckedChange={view.setGrid}>
            Show grid
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={view.box} onCheckedChange={view.setBox}>
            Show selection box
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={view.stats} onCheckedChange={view.setStats}>
            Debug statistics
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={view.clean} onCheckedChange={view.setClean}>
            Clean preview
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={stacked || !canSplit}
            disabled={!canSplit}
            onCheckedChange={onStacked}
          >
            Stack side panels
          </DropdownMenuCheckboxItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger inset>Windows</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {DOCKS.map(([id, name]) => (
                <DropdownMenuCheckboxItem
                  key={id}
                  checked={dock === id}
                  onCheckedChange={(open) => onDock(open ? id : null)}
                >
                  {name}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="xs" variant="ghost">
            Help
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onSelect={() =>
              openExternal({
                url: 'https://docs.wallpaperengine.io/en/scene/first/gettingstarted.html',
              })
            }
          >
            <BookOpen />
            Designer documentation
          </DropdownMenuItem>
          <DropdownMenuItem
            inset
            onSelect={() =>
              openExternal({
                url: 'https://docs.wallpaperengine.io/en/scene/scenescript/introduction.html',
              })
            }
          >
            SceneScript reference
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
