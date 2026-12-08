import { PageHeader } from '../../components/layout'
import { AccountSettings, HelpSettingsLink, SettingsSection } from '../../components/profile'
import { ROUTES } from '../../routes/paths'

export function CommandStaffSettingsPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-8">
      <PageHeader title="Settings" className="!border-b-0 !px-0 !pt-6" />
      <AccountSettings>
        <SettingsSection title="Support">
          <HelpSettingsLink to={ROUTES.commandStaffHelp} />
        </SettingsSection>
      </AccountSettings>
    </div>
  )
}
