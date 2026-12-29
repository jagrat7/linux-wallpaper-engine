import {
  MAKER_SCENE_OPTIONS,
  isMakerPropertyActive,
  makerEffectValue,
  type MakerDocument,
} from '@wallpaperx/contracts/maker'
import { makerSceneSections } from '@wallpaperx/maker-space'
import { Switch } from '@/components/ui/switch'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { isBindable, setSceneValue, toggleSceneBinding } from '@/lib/maker'
import { InspectorSection } from './inspector-section'
import { PropertyRow } from './property-row'

const ALL = { properties: MAKER_SCENE_OPTIONS }

// Every row keeps the expose toggle's slot, so controls line up across sections
const exposable = MAKER_SCENE_OPTIONS.some((option) => isBindable(option))

/** The scene's own options: bloom, background, camera, camera shake and parallax. */
export function SceneSettings({
  document,
  change,
  followsHdr,
}: {
  document: MakerDocument
  change: MakerChange
  followsHdr: boolean
}) {
  const settings = document.scene ?? { values: {} }

  return (
    <div className="space-y-4">
      {makerSceneSections(document.space !== undefined).map(({ title, toggle, options }) => {
        const shown = options.filter((option) => isMakerPropertyActive(settings, ALL, option))
        return (
          <InspectorSection
            key={title}
            title={title}
            action={
              toggle && (
                <Switch
                  aria-label={title}
                  checked={makerEffectValue(settings, toggle) === true}
                  onCheckedChange={(on) => change((current) => setSceneValue(current, toggle, on))}
                />
              )
            }
          >
            {shown.map((option) => (
              <PropertyRow
                key={option.key}
                property={option}
                settings={settings}
                padTrailing={exposable}
                followsHdr={followsHdr}
                change={change}
                set={(current, value) => setSceneValue(current, option, value)}
                expose={(current) => toggleSceneBinding(current, title, option)}
                group={`scene:${option.key}`}
              />
            ))}
          </InspectorSection>
        )
      })}
    </div>
  )
}
