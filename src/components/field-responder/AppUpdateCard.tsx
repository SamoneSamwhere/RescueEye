import { Download, RefreshCw } from 'lucide-react'
import { Button, buttonClasses, Card } from '../ui'
import { APP_BUILD, applyUpdate, checkForUpdate, useAppUpdate } from '../../lib/appUpdate'
import { formatDateTime } from '../../lib/formatDateTime'

/** On the home screen, only when there is something to do. */
export function AppUpdateCard() {
  const update = useAppUpdate()
  if (update.status !== 'ready' && update.status !== 'reinstall') return null

  return (
    <Card className="flex items-center gap-3 px-4 py-3" role="status">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">
          {update.status === 'ready' ? 'Update ready' : 'New app version available'}
        </p>
        <p className="text-xs text-foreground-secondary">
          {update.status === 'ready'
            ? 'It installs the next time you open the app.'
            : 'Download it, then open the file to install.'}
        </p>
      </div>
      <UpdateAction />
    </Card>
  )
}

/** In Settings: which version this is, and a way to check by hand. */
export function AppVersionRow() {
  const update = useAppUpdate()

  const text = {
    idle: 'Updates install by themselves.',
    checking: 'Checking for updates…',
    current: 'You have the latest version.',
    downloading: 'Downloading an update…',
    ready: 'An update is ready.',
    failed: "Couldn't check for updates. Try again when online.",
    reinstall: 'A new app version is available.',
  }[update.status]

  return (
    <div className="flex items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">
          Version from {formatDateTime(new Date(APP_BUILD * 1000).toISOString())}
        </p>
        <p className="text-xs text-foreground-secondary" role="status">
          {text}
        </p>
      </div>
      <UpdateAction />
      {update.status === 'current' || update.status === 'failed' || update.status === 'idle' ? (
        <Button variant="outline" size="sm" onClick={() => void checkForUpdate()}>
          <RefreshCw className="size-3.5" />
          Check
        </Button>
      ) : null}
    </div>
  )
}

function UpdateAction() {
  const update = useAppUpdate()
  if (update.status === 'ready') {
    return (
      <Button size="sm" className="min-h-11 shrink-0" onClick={() => void applyUpdate()}>
        Update now
      </Button>
    )
  }
  if (update.status === 'reinstall') {
    return (
      // Another site's address, so Android opens it in the phone's browser, which downloads the APK.
      <a href={update.apkUrl} target="_blank" rel="noreferrer" className={buttonClasses('primary', 'sm', 'min-h-11 shrink-0 gap-1.5')}>
        <Download className="size-3.5" />
        Download
      </a>
    )
  }
  return null
}
