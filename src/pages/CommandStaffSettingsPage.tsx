import { PageHeader } from '../components/layout'
import { AccountSettings } from '../components/profile'

export function CommandStaffSettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Manage your account and security" />
      <div className="px-4 py-6">
        <AccountSettings />
      </div>
    </>
  )
}
