import { motion } from 'framer-motion'
import { AlertCircle, Check, Copy, Info, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '~/lib/utils'

interface ErrorMessageProps {
  message: string | null
  setMessage: (message: string | null) => void
  className?: string
  /** The message alone, small and cut after three lines, for over a picture. */
  compact?: boolean
  /** Tells what was done, instead of what went wrong. */
  note?: boolean
  /**
   * Auto-dismiss duration in milliseconds, paused while the pointer is over the message.
   * Set to 0 to disable auto-dismiss. Default is 8000ms (8 seconds)
   */
  autoDismissTimeout?: number
}

export const ErrorMessage = ({
  message,
  setMessage,
  className = '',
  compact = false,
  note = false,
  autoDismissTimeout = 8000,
}: ErrorMessageProps) => {
  const [hovered, setHovered] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (message && !hovered && autoDismissTimeout > 0) {
      const timer = setTimeout(() => {
        setMessage(null)
      }, autoDismissTimeout)

      return () => clearTimeout(timer)
    }
    return undefined
  }, [message, hovered, setMessage, autoDismissTimeout])

  if (!message) return null
  const Icon = note ? Info : AlertCircle
  const action = note ? undefined : 'text-destructive hover:text-destructive/80'

  const copy = () => {
    void navigator.clipboard.writeText(message).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className={cn(
        'group text-destructive relative mb-2 flex items-start gap-2 rounded-md py-2 pr-1 pl-3 text-sm',
        compact && 'text-foreground mb-1 gap-1.5 p-0 text-xs',
        note && 'text-foreground bg-muted',
        className,
      )}
    >
      <Icon
        className={cn(
          'mt-0.5 size-4 shrink-0',
          compact && 'text-destructive-foreground mt-px size-3.5',
        )}
      />
      <span
        title={compact ? message : undefined}
        className={cn('min-w-0 flex-1 break-words select-text', compact && 'line-clamp-3')}
      >
        {message}
      </span>
      <div
        className={cn(
          '-mt-1 flex shrink-0 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100',
          compact && 'hidden',
        )}
      >
        <IconButton
          icon={copied ? Check : Copy}
          size="sm"
          onClick={copy}
          aria-label={copied ? 'Copied' : note ? 'Copy message' : 'Copy error message'}
          title={copied ? 'Copied' : 'Copy'}
          className={action}
        />
        <IconButton
          icon={X}
          size="sm"
          onClick={() => setMessage(null)}
          aria-label={note ? 'Close message' : 'Close error message'}
          className={action}
        />
      </div>
    </motion.div>
  )
}
