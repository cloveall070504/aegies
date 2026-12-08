import { Navigate } from 'react-router-dom'
import useAuthStore from '../../store/authStore'
import StudentHome from './StudentHome'
import TeacherHome from './TeacherHome'

export default function Dashboard() {
  const { user } = useAuthStore()
  const role = user?.role || 'student'
  // 管理员统一走后台管理系统，不再渲染业务工作台首页
  if (role === 'admin') return <Navigate to="/admin" replace />
  if (role === 'teacher') return <TeacherHome />
  return <StudentHome />
}
