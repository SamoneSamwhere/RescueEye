import { useState } from 'react'
import { Users } from 'lucide-react'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, Badge, Button, ConfirmModal, EmptyState, Pagination } from '../ui'
import { useToast } from '../../features/toast'
import { usePagination } from '../../hooks/usePagination'
import { USER_ROLE_LABEL } from '../../lib/labels'
import { formatDateTime } from '../../lib/formatDateTime'
import { cn } from '../../lib/cn'
import type { User, UserAccountStatus } from '../../types/user'

/** Only the fields this table actually displays — deliberately excludes the mock `password` field on the full user record. */
type DisplayUser = Pick<User, 'id' | 'name' | 'email' | 'phone' | 'role' | 'accountStatus' | 'createdAt'>

interface UserStatusTableProps {
  users: DisplayUser[]
  onSetStatus: (userId: string, status: UserAccountStatus) => Promise<boolean>
  /** Briefly highlights one row — e.g. a user just created from the Add Staff wizard. */
  highlightUserId?: string
}

export function UserStatusTable({ users, onSetStatus, highlightUserId }: UserStatusTableProps) {
  const { pageItems, pagination } = usePagination(users)
  const toast = useToast()
  const [changing, setChanging] = useState<DisplayUser | null>(null)
  const deactivating = changing?.accountStatus === 'ACTIVE'

  async function changeStatus(user: DisplayUser) {
    const ok = await onSetStatus(user.id, deactivating ? 'INACTIVE' : 'ACTIVE')
    if (ok) toast.success(`${user.name}'s account is now ${deactivating ? 'inactive' : 'active'}.`)
    return ok
  }

  if (users.length === 0) {
    return <EmptyState icon={Users} title="No staff yet" description="Use the Add button to create your first account." />
  }

  return (
    <>
      <Table footer={<Pagination {...pagination} />}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Phone</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Added</TableHead>
            <TableHead>Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pageItems.map((user) => (
            <TableRow
              key={user.id}
              className={cn(
                user.id === highlightUserId && 'motion-safe:transition-colors motion-safe:duration-[2000ms] bg-accent-subtle',
              )}
            >
              <TableCell className="font-medium text-foreground">{user.name}</TableCell>
              <TableCell>{user.email}</TableCell>
              <TableCell>{user.phone ?? '—'}</TableCell>
              <TableCell>{USER_ROLE_LABEL[user.role]}</TableCell>
              <TableCell>
                <Badge tone={user.accountStatus === 'ACTIVE' ? 'success' : 'neutral'}>
                  {user.accountStatus === 'ACTIVE' ? 'Active' : 'Inactive'}
                </Badge>
              </TableCell>
              <TableCell className="whitespace-nowrap text-foreground-muted">{formatDateTime(user.createdAt)}</TableCell>
              <TableCell>
                {user.accountStatus === 'ACTIVE' ? (
                  <Button size="sm" variant="danger" onClick={() => setChanging(user)}>
                    Deactivate
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setChanging(user)}>
                    Activate
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {changing ? (
        <ConfirmModal
          title={deactivating ? 'Deactivate account?' : 'Activate account?'}
          confirmLabel={deactivating ? 'Deactivate' : 'Activate'}
          danger={deactivating}
          onConfirm={() => changeStatus(changing)}
          onClose={() => setChanging(null)}
        >
          <p>
            <strong>{changing.name}</strong> ({USER_ROLE_LABEL[changing.role]}){' '}
            {deactivating
              ? "won't be able to sign in. Nothing is deleted, and you can activate the account again anytime."
              : 'will be able to sign in again.'}
          </p>
        </ConfirmModal>
      ) : null}
    </>
  )
}
