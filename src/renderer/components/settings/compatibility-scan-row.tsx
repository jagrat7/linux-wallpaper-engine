import { useState } from 'react'
import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { X, ScanSearch, AlertTriangle, XCircle, CheckCircle2, HelpCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { COMPATIBILITY_CONFIG, type CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import { SettingRowArrow } from './controls/setting-row-arrow'
import { SettingRow } from './controls/setting-row-overlay'
import { ScanReportTable } from './scan-report-table'

const STATUS_ICONS: Record<CompatibilityStatus, typeof CheckCircle2> = {
  perfect: CheckCircle2,
  minor: AlertTriangle,
  major: AlertTriangle,
  broken: XCircle,
  unknown: HelpCircle,
}

const scanAtom = rpcMutation('wallpaper.scanAll', { invalidates: ['wallpaper.getScanReport'] })
const abortAtom = rpcMutation('wallpaper.abortScan')

export function CompatibilityScanRow() {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)

  const [scan, startScan] = useAtom(scanAtom)
  const isScanning = scan.waiting
  const abort = useAtomSet(abortAtom)

  const progress = useAtomValue(
    rpcQuery('wallpaper.getScanProgress', undefined, {
      enabled: isScanning,
      refetchInterval: isScanning ? 1000 : 0,
    }),
    dataOf,
  )

  const report = useAtomValue(rpcQuery('wallpaper.getScanReport'), dataOf)

  const handleStartScan = () => {
    setDialogOpen(false)
    startScan()
  }

  const handleAbort = () => {
    abort()
  }

  const progressPercent = progress?.total
    ? Math.round((progress.scanned / progress.total) * 100)
    : 0

  const hasReport = !!report && report.length > 0

  // Group report by status
  const statusCounts = report?.reduce(
    (acc, r) => {
      acc[r.status] = (acc[r.status] ?? 0) + 1
      return acc
    },
    {} as Record<string, number>,
  )

  return (
    <>
      {isScanning && progress?.running ? (
        <div className="space-y-2 py-2">
          <div className="flex items-center justify-between">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                Testing {progress.scanned}/{progress.total}
              </p>
              <p className="text-muted-foreground truncate text-xs">{progress.current}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={handleAbort}>
              <X className="mr-1 size-4" />
              Cancel
            </Button>
          </div>
          <div className="bg-secondary h-2 w-full overflow-hidden rounded-full">
            <div
              className="bg-primary h-full rounded-full transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      ) : (
        <SettingRow label="Test all wallpapers">
          <AlertDialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={isScanning} className="bg-transparent">
                <ScanSearch />
                {hasReport ? 'Rescan' : 'Scan'}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Scan Wallpaper Compatibility</AlertDialogTitle>
                <AlertDialogDescription>
                  This will test each wallpaper by briefly running it in a small hidden window.
                  Wallpapers you&apos;ve already tagged will be skipped. This may take several
                  minutes depending on how many wallpapers you have.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={handleStartScan}>Start Scan</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </SettingRow>
      )}

      {hasReport && !isScanning && (
        <SettingRow
          label={
            <span className="flex items-center gap-3 text-xs">
              {statusCounts &&
                (['perfect', 'minor', 'major', 'broken'] as const).map((status) => {
                  const count = statusCounts[status]
                  if (!count) return null
                  const config = COMPATIBILITY_CONFIG[status]
                  const Icon = STATUS_ICONS[status]
                  return (
                    <span key={status} className={cn('flex items-center gap-1', config.textColor)}>
                      <Icon className="size-3" />
                      {count}
                    </span>
                  )
                })}
              <span className="text-muted-foreground">{report.length} tested</span>
            </span>
          }
        >
          <SettingRowArrow aria-label="Scan report" onClick={() => setReportOpen(true)} />
        </SettingRow>
      )}

      <AlertDialog open={reportOpen} onOpenChange={setReportOpen}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Scan Report</AlertDialogTitle>
          </AlertDialogHeader>
          <ScanReportTable entries={report ?? []} />
          <AlertDialogFooter>
            <AlertDialogCancel>Close</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
