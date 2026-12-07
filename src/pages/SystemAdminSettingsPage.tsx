import { PageHeader } from '../components/layout'
import { AccountSettings, HelpSettingsLink, SettingsSection } from '../components/profile'
import { ROUTES } from '../routes/paths'

export function SystemAdminSettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="px-4 py-6">
        <AccountSettings>
          <SettingsSection title="Support">
            <HelpSettingsLink to={ROUTES.systemAdminHelp} />
          </SettingsSection>
        </AccountSettings>
      </div>
    </>
  )
}
