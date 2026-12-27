import { use } from 'react'
import { X } from 'lucide-react'
import { MAKER_SOUND_EXTENSIONS } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { IconButton } from '@/components/ui/icon-button'
import { MediaContext } from '@/hooks/use-media-import'
import {
  SOUND_MODES,
  soundFiles,
  soundMode,
  withSoundFiles,
  withSoundMode,
  type SoundLayer,
} from '@/lib/maker-media'
import { cn } from '@/lib/utils'
import { ImportButton } from './import-button'
import { InspectorRow } from './inspector-row'
import { NumberField, PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'
import { ValueSlider } from './value-slider'

// Wallpaper Engine's: loud all over the canvas, and quieter past its sides
const DEFAULT_SPATIAL = { attenuation: 1, near: 1 }

/** A sound layer's files, and when, how loud and from where it plays them. */
export function SoundSettings({
  layer,
  update,
}: {
  layer: SoundLayer
  /** `field` groups quick edits to it into one undo step. */
  update: (field: string, edit: (layer: SoundLayer) => SoundLayer) => void
}) {
  const { canPlayMedia } = use(MediaContext)
  const files = soundFiles(layer)
  const mode = soundMode(layer)
  const { pause, spatial } = layer
  const needsRenderer = files.length > 1 || pause || spatial || layer.startSilent
  return (
    <>
      <p className="text-muted-foreground px-1 pb-1 text-xs">The preview plays no sound</p>
      <ul className="px-1 text-xs" aria-label="Sound files">
        {files.map((file, index) => (
          <li key={file} className="flex min-h-7 items-center gap-1">
            <span className="min-w-0 flex-1 truncate" title={file}>
              {file.replace(/^sounds\//, '')}
            </span>
            {files.length > 1 && (
              <IconButton
                icon={X}
                size="sm"
                aria-label={`Remove ${file.replace(/^sounds\//, '')}`}
                title="Remove"
                onClick={() =>
                  update('files', (current) =>
                    withSoundFiles(current, soundFiles(current).toSpliced(index, 1)),
                  )
                }
              />
            )}
          </li>
        ))}
      </ul>
      <ImportButton
        label="Add another file"
        target="sound"
        accept={MAKER_SOUND_EXTENSIONS}
        onImport={(file) =>
          update('files', (current) => withSoundFiles(current, [...soundFiles(current), file]))
        }
      />
      {files.length > 1 && (
        <p className="text-muted-foreground px-1 pb-1 text-xs">
          One is picked at random each time it plays
        </p>
      )}
      <InspectorRow label="Plays">
        {(labelId) => (
          <SelectControl
            options={SOUND_MODES}
            value={mode}
            labelledBy={labelId}
            triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
            onChange={(next) => update('mode', (current) => withSoundMode(current, next))}
          />
        )}
      </InspectorRow>
      {pause && (
        <InspectorRow label="Pause between">
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
              {(['Shortest pause', 'Longest pause'] as const).map((label, index) => (
                <NumberField
                  key={label}
                  label={label}
                  suffix="s"
                  value={pause[index]}
                  min={index === 0 ? 0 : pause[0]}
                  className="flex-1"
                  onChange={(value) =>
                    update('pause', (current) => ({
                      ...current,
                      pause: index === 0 ? [value, Math.max(value, pause[1])] : [pause[0], value],
                    }))
                  }
                />
              ))}
            </div>
          )}
        </InspectorRow>
      )}
      <InspectorRow label="Volume">
        {(labelId) => (
          <ValueSlider
            min={0}
            max={1}
            step={0.01}
            floor={0}
            ceiling={1}
            value={layer.volume}
            labelledBy={labelId}
            onChange={(volume) => update('volume', (current) => ({ ...current, volume }))}
          />
        )}
      </InspectorRow>
      <SwitchRow
        label="Start silent"
        checked={layer.startSilent ?? false}
        onChange={(startSilent) =>
          update('startSilent', (current) => ({ ...current, startSilent }))
        }
      />
      {layer.startSilent && (
        <p className="text-muted-foreground px-1 pb-1 text-xs">
          A script starts it: <code>thisScene.getLayer(&apos;{layer.name}&apos;).play()</code>
        </p>
      )}
      <SwitchRow
        label="From its place"
        checked={spatial !== undefined}
        onChange={(on) =>
          update('spatial', (current) => ({
            ...current,
            spatial: on ? DEFAULT_SPATIAL : undefined,
          }))
        }
      />
      {spatial && (
        <>
          <p className="text-muted-foreground px-1 pb-1 text-xs">
            Louder on the side of the canvas it is on. Only for mono files.
          </p>
          {(
            [
              ['attenuation', 'Fades by', 0, 5],
              ['near', 'Full within', 0.01, 3],
            ] as const
          ).map(([field, label, floor, max]) => (
            <InspectorRow key={field} label={label}>
              {(labelId) => (
                <ValueSlider
                  min={0}
                  max={max}
                  step={0.01}
                  floor={floor}
                  value={spatial[field]}
                  labelledBy={labelId}
                  onChange={(value) =>
                    update(field, (current) => ({
                      ...current,
                      spatial: { ...(current.spatial ?? DEFAULT_SPATIAL), [field]: value },
                    }))
                  }
                />
              )}
            </InspectorRow>
          ))}
        </>
      )}
      {needsRenderer && !canPlayMedia && (
        <p className="text-warning px-1 pb-1 text-xs">
          Your linux-wallpaperengine plays every file at once, from the start. Update it to hear
          this as set.
        </p>
      )}
    </>
  )
}
