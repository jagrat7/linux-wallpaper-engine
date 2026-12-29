import { Clock, Images, Moon, Palette, Shuffle, Sun, Zap } from 'lucide-react'
import { minutesToDelay } from '@/lib/utils'
import { followsTheme } from '@wallpaperx/playlist'
import { whenLabel } from './when-menu'
import { PLAYLIST_TIME_UNIT_OPTIONS, type Playlist } from '@wallpaperx/contracts/playlist'

/**
 * How many pictures it has, how long each one stays, whether they are shuffled, and
 * whether it follows the desktop's theme or starts with it.
 */
export function PlaylistFacts({ playlist }: { playlist: Playlist }) {
  const { wallpapers, settings, startWhen, dayNight, half, resting } = playlist
  const [day, night] = half === 'day' ? [wallpapers, resting] : [resting, wallpapers]
  const lists = dayNight
    ? [
        { icon: Sun, count: day.length, when: 'by day' },
        { icon: Moon, count: night.length, when: 'by night' },
      ]
    : [{ icon: Images, count: wallpapers.length, when: '' }]
  const { value, unit } = minutesToDelay(settings.delay)
  const label = PLAYLIST_TIME_UNIT_OPTIONS.find((option) => option.value === unit)?.label
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] leading-5 font-medium drop-shadow-[0_1px_2px_rgb(0_0_0/.8)] *:flex *:items-center *:gap-1.5 [&_svg]:size-4 [&_svg]:shrink-0">
      {lists.map(({ icon: Icon, count, when }) => (
        <span key={when}>
          <Icon aria-hidden />
          {count}
          <span className="sr-only">
            {count === 1 ? 'wallpaper' : 'wallpapers'} {when}
          </span>
        </span>
      ))}
      <span>
        <Clock aria-hidden />
        <span className="sr-only">Every</span>
        {value} {label}
      </span>
      {settings.order === 'random' && (
        <span>
          <Shuffle aria-hidden />
          <span className="sr-only">Shuffle</span>
        </span>
      )}
      {followsTheme(playlist) && (
        <span title="Follows your theme">
          <Palette aria-hidden />
          <span className="sr-only">Follows your theme</span>
        </span>
      )}
      {startWhen && (
        <span title={`Auto-starts: ${whenLabel(startWhen)}`} className="min-w-0">
          <Zap aria-hidden />
          <span className="sr-only">Auto-starts:</span>
          <span className="truncate">{whenLabel(startWhen)}</span>
        </span>
      )}
    </div>
  )
}
