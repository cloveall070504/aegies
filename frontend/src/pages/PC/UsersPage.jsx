import UserManagement from '../../components/UserManagement'

export default function UsersPage({ manageAdmins = false }) {
  return <UserManagement manageAdmins={manageAdmins} />
}
