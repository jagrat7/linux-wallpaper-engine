import { useState } from 'react'
import { ChevronDown, Eye, Languages, Plus } from 'lucide-react'
import type { MakerDocument, MakerProject } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { boundProperties, removeUserProperty } from '@/lib/maker'
import { SETTING_KINDS, addSetting, reorderSettings, settingLabel } from '@/lib/maker-user-settings'
import { SettingDetails } from './setting-details'
import { SettingListRow } from './setting-list-row'
import { SettingsPreview } from './settings-preview'
import { TranslationsDialog } from './translations-dialog'

const KIND_GROUPS = [
  { label: 'Settings', layout: undefined },
  { label: 'Layout', layout: true },
]

/**
 * The settings the finished wallpaper offers, in the order its users see them: add, order and edit
 * them, translate their texts, and try them as the library will show them.
 */
export function UserProperties({
  project,
  document,
  change,
}: {
  project: MakerProject
  document: MakerDocument
  change: MakerChange
}) {
  const { properties } = document
  const [picked, setPicked] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [translating, setTranslating] = useState(false)
  const selected = properties.find(({ name }) => name === picked) ?? properties[0]
  const bound = boundProperties(document)

  const add = (type: (typeof SETTING_KINDS)[number]['type']) =>
    change((current) => {
      const added = addSetting(current, type, selected?.name)
      setPicked(added.name)
      return added.document
    })

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="outline">
              <Plus /> Add setting <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {KIND_GROUPS.map(({ label, layout }) => (
              <div key={label}>
                <DropdownMenuLabel>{label}</DropdownMenuLabel>
                {SETTING_KINDS.filter((kind) => kind.layout === layout && kind.only !== 'web').map(
                  (kind) => (
                    <DropdownMenuItem key={kind.type} onClick={() => add(kind.type)}>
                      {kind.label}
                    </DropdownMenuItem>
                  ),
                )}
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="xs"
          variant="ghost"
          disabled={properties.length === 0}
          onClick={() => setTranslating(true)}
        >
          <Languages /> Translations
        </Button>
        <Button
          size="xs"
          variant={previewing ? 'secondary' : 'ghost'}
          aria-pressed={previewing}
          disabled={properties.length === 0}
          onClick={() => setPreviewing(!previewing)}
        >
          <Eye /> Try it
        </Button>
      </div>
      {!selected ? (
        <p className="text-muted-foreground p-4 text-xs">
          Add a setting, or expose one of a layer, effect or the scene, to let people adjust it
          after applying the wallpaper.
        </p>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(12rem,1fr)_minmax(16rem,1.4fr)] gap-2 p-2">
          <Sortable
            value={properties.map(({ name }) => name)}
            onValueChange={(names) => change((current) => reorderSettings(current, names))}
            className="scrollbar-styled min-h-0 gap-0.5 overflow-y-auto"
          >
            {properties.map((property) => (
              <SettingListRow
                key={property.name}
                property={property}
                picked={property === selected}
                onPick={() => setPicked(property.name)}
                onRemove={() =>
                  change((current) => removeUserProperty(current, property.name), {
                    removed: property.text || settingLabel(property.type),
                  })
                }
              />
            ))}
          </Sortable>
          <div className="scrollbar-styled border-border/65 min-h-0 overflow-y-auto border-l pl-2">
            {previewing ? (
              <SettingsPreview document={document} folder={project.path} />
            ) : (
              <SettingDetails
                key={selected.name}
                project={project}
                document={document}
                property={selected}
                bound={bound.has(selected.name)}
                change={change}
                onRenamed={setPicked}
              />
            )}
          </div>
        </div>
      )}
      {translating && (
        <TranslationsDialog
          document={document}
          change={change}
          onClose={() => setTranslating(false)}
        />
      )}
    </div>
  )
}
