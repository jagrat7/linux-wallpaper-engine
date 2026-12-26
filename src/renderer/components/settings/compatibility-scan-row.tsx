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
import {
  X,
  ScanSearch,
  AlertTriangle,
  XCircle,
  CheckCircle2,
  HelpCircle,
  FileText,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { COMPATIBILITY_CONFIG, type CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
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

  // Group report by status
  const statusCounts = report?.reduce(
    (acc, r) => {
      acc[r.status] = (acc[r.status] ?? 0) + 1
      return acc
    },
    {} as Record<string, number>,
  )

  return (
    <div>
      <div className="space-y-3 px-4 py-3">
        {isScanning && progress?.running ? (
          <div className="space-y-3">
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
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm">Scan all wallpapers</p>
              <p className="text-muted-foreground text-xs">
                Test each wallpaper for compatibility issues
              </p>
            </div>
            <AlertDialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" disabled={isScanning}>
                  <ScanSearch className="mr-2 size-4" />
                  {report && report.length > 0 ? 'Rescan' : 'Scan'}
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
          </div>
        )}

        {/* Scan Report Summary */}
        {report && report.length > 0 && !isScanning && (
          <button
            className="bg-secondary/50 hover:bg-secondary flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs transition-colors"
            onClick={() => setReportOpen(true)}
          >
            <div className="flex items-center gap-3">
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
            </div>
            <FileText className="text-muted-foreground size-3.5" />
          </button>
        )}

        {/* Report Dialog */}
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
      </div>
    </div>
  )
}
