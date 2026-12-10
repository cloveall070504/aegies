import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import useAuthStore from './store/authStore'
import useThemeStore from './store/themeStore'
import ErrorBoundary from './components/ErrorBoundary'

// PC 端页面
import Login from './pages/PC/Login'
import AdminLogin from './pages/PC/AdminLogin'
import Dashboard from './pages/PC/Dashboard'
import Sandbox from './pages/PC/Sandbox'
import Profile from './pages/PC/Profile'
import Cases from './pages/PC/Cases'
import Docs from './pages/PC/Docs'
import Nexus from './pages/PC/Nexus'
import AdminDashboard from './pages/PC/AdminDashboard'
import AdminHome from './pages/PC/AdminHome'
import Assignments from './pages/PC/Assignments'
import SimTrain from './pages/PC/SimTrain'
import TrainingReport from './pages/PC/TrainingReport'
import TrainingOverview from './pages/PC/TrainingOverview'
import VisionCam from './pages/Mobile/VisionCam'
import ArSimulator from './pages/Mobile/ArSimulator'
import MobileLogin from './pages/Mobile/MobileLogin'
import TeacherWorkbench from './pages/PC/TeacherWorkbench'
import StudentManagement from './pages/PC/StudentManagement'
import CaseManagement from './pages/PC/CaseManagement'
import QuizManagement from './pages/PC/QuizManagement'
import RiskPointManagement from './pages/PC/RiskPointManagement'
import InferReview from './pages/PC/InferReview'
import TrainingReportTeacher from './pages/PC/TrainingReportTeacher'
import SystemInfo from './pages/PC/SystemInfo'
import SystemSettings from './pages/PC/SystemSettings'
import UsersPage from './pages/PC/UsersPage'
import SensorDashboard from './pages/PC/SensorDashboard'

// 布局
import PCLayout from './layouts/PCLayout'
import AdminLayout from './layouts/AdminLayout'
import './styles/admin.css'

function Protected({ children }) {
  const { token } = useAuthStore()
  const location = useLocation()
  if (!token) {
    // 移动端路径未登录 → 跳手机专用登录页；否则跳 PC 登录页
    const loginPath = location.pathname.startsWith('/m/') ? '/m/login' : '/login'
    return <Navigate to={loginPath} replace state={{ from: location }} />
  }
  return <ErrorBoundary>{children}</ErrorBoundary>
}

const ROLE_LABEL = { superadmin: '超级管理员', admin: '管理员', teacher: '教师', student: '学生' }

/** 角色守卫：superadmin 自动继承 admin 权限（与后端 require_roles 行为一致） */
function RoleGuard({ children, roles }) {
  const { token, user } = useAuthStore()
  const location = useLocation()
  if (!token) return <Navigate to="/login" replace state={{ from: location }} />
  const allowed = roles.includes('admin') ? [...roles, 'superadmin'] : roles
  if (user && !allowed.includes(user.role)) {
    const roleLabel = ROLE_LABEL[user.role] || user.role
    const needLabel = allowed.map((r) => ROLE_LABEL[r] || r).join(' / ')
    return (
      <PCLayout>
        <div className="card" style={{ maxWidth: 520, margin: '40px auto', textAlign: 'center', padding: 32 }}>
          <div style={{ fontSize: 48 }}>🔒</div>
          <h2 style={{ margin: '12px 0 8px' }}>无访问权限</h2>
          <p className="muted">当前身份为「{roleLabel}」，该页面仅限 {needLabel} 访问。<br />请用对应账号登录，或在左侧切换角色体验。</p>
          <button className="btn" style={{ marginTop: 16 }} onClick={() => window.history.back()}>返回上一页</button>
        </div>
      </PCLayout>
    )
  }
  return <ErrorBoundary>{children}</ErrorBoundary>
}

export default function App() {
  const { theme } = useThemeStore()
  const { user } = useAuthStore()
  // 学生走数字人主页（单页体验），管理员/超级管理员直进后台，教师走工作台
  const home = user?.role === 'student' ? '/nexus' : ['admin', 'superadmin'].includes(user?.role) ? '/admin' : '/dashboard'
  const location = useLocation()

  useEffect(() => {
    document.body.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  return (
    <Routes>
      {/* 登录 */}
      <Route path="/login" element={<Login />} />
      {/* 后台管理系统 · 独立登录页（仅管理员） */}
      <Route path="/admin/login" element={<AdminLogin />} />

      {/* 移动端 · 摄像头纠错（全屏，不加 PCLayout，手机直接访问） */}
      <Route
        path="/m/vision"
        element={<Protected><VisionCam /></Protected>}
      />
      {/* 移动端 · 手机模拟 AR（全屏，伪 AR 扫描框 + 后端真实识别） */}
      <Route
        path="/m/ar"
        element={<Protected><ArSimulator /></Protected>}
      />
      {/* 移动端 · 手机专用登录页（竖屏单栏，登录后跳回 /m/* 原页面） */}
      <Route
        path="/m/login"
        element={<MobileLogin />}
      />

      {/* PC 端 */}
      <Route
        path="/dashboard"
        element={<Protected><PCLayout><Dashboard /></PCLayout></Protected>}
      />
      <Route
        path="/sandbox"
        element={<Protected><PCLayout><Sandbox /></PCLayout></Protected>}
      />
      <Route
        path="/profile"
        element={<Protected><PCLayout><Profile /></PCLayout></Protected>}
      />
      <Route
        path="/cases"
        element={<Protected><PCLayout><Cases /></PCLayout></Protected>}
      />
      {/* 教师/管理员：文档管理与知识库构建（上传规范文档→AI抽取风险点） */}
      <Route
        path="/docs"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><Docs /></PCLayout></RoleGuard>}
      />
      {/* 学生端 · 数字人主页（单页，不切路由；非学生会被 Nexus 内部重定向回工作台） */}
      <Route
        path="/nexus"
        element={<Protected><Nexus /></Protected>}
      />
      {/* 管理员后台管理系统（独立布局，收纳管理员专属功能） */}
      <Route
        path="/admin"
        element={<RoleGuard roles={['admin']}><AdminLayout /></RoleGuard>}
      >
        <Route index element={<AdminHome />} />
        <Route path="org" element={<AdminDashboard />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="admins" element={<RoleGuard roles={['superadmin']}><UsersPage /></RoleGuard>} />
        <Route path="settings" element={<SystemSettings />} />
        <Route path="system" element={<SystemInfo />} />
      </Route>
      <Route
        path="/assignments"
        element={<Protected><PCLayout><Assignments /></PCLayout></Protected>}
      />
      <Route
        path="/students"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><StudentManagement /></PCLayout></RoleGuard>}
      />
      {/* 教师：学生账号管理（逐级负责制，只有教师能进） */}
      <Route
        path="/student-accounts"
        element={<RoleGuard roles={['teacher']}><PCLayout><UsersPage /></PCLayout></RoleGuard>}
      />
      {/* 教师：本班组织风险画像（只读，后端强制锁定本班） */}
      <Route
        path="/org-profile"
        element={<RoleGuard roles={['teacher']}><PCLayout><AdminDashboard /></PCLayout></RoleGuard>}
      />
      {/* PC：教师内容创作台（可视化编辑场景/题库） */}
      <Route
        path="/teacher"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><TeacherWorkbench /></PCLayout></RoleGuard>}
      />
      {/* 教师/管理员：案例管理（闭环输入端） */}
      <Route
        path="/cases-manage"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><CaseManagement /></PCLayout></RoleGuard>}
      />
      {/* 教师/管理员：风险点管理（知识库编辑/审核 + 学生反馈闭环） */}
      <Route
        path="/risk-points"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><RiskPointManagement /></PCLayout></RoleGuard>}
      />
      {/* 教师/管理员：题库管理 */}
      <Route
        path="/quiz-manage"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><QuizManagement /></PCLayout></RoleGuard>}
      />
      {/* 教师/管理员：推演批改 */}
      <Route
        path="/review"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><InferReview /></PCLayout></RoleGuard>}
      />
      {/* 教师/管理员：培训报告（闭环输出端） */}
      <Route
        path="/training-report"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><TrainingReportTeacher /></PCLayout></RoleGuard>}
      />
      {/* PC：分步骤模拟培训 */}
      <Route
        path="/sim/:sceneCode/:stage"
        element={<Protected><PCLayout><SimTrain /></PCLayout></Protected>}
      />
      {/* PC：培训总览（所有场景进度） */}
      <Route
        path="/training"
        element={<Protected><PCLayout><TrainingOverview /></PCLayout></Protected>}
      />
      {/* PC：单场景培训前后对比报告 */}
      <Route
        path="/training/:sceneCode"
        element={<Protected><PCLayout><TrainingReport /></PCLayout></Protected>}
      />
      {/* 教师/管理员：传感器实时看板（ESP32 硬件接入） */}
      <Route
        path="/sensors"
        element={<RoleGuard roles={['teacher', 'admin']}><PCLayout><SensorDashboard /></PCLayout></RoleGuard>}
      />
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  )
}
