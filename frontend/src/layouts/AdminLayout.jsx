import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import useAuthStore from '../store/authStore'

/**
 * 后台管理系统布局（仅管理员）。
 *
 * 与 PCLayout（学生/教师/管理员混用的业务侧边栏）区分开：
 * 后台是「系统治理」专属空间，用独立的导航收拢管理员专属功能，
 * 避免和教学业务菜单混在一起。
 */
const MENU = [
  { to: '/admin', label: '系统总览', icon: '🏠', end: true },
  { to: '/admin/org', label: '组织风险画像', icon: '📊' },
  { to: '/admin/users', label: '教师账号', icon: '👥' },
  { to: '/admin/settings', label: '系统设置', icon: '⚙️' },
  { to: '/admin/system', label: '系统信息', icon: '📡' },
]

// 超级管理员只管管理员账号，不重复显示教师账号入口
const SUPER_MENU = [
  ...MENU.slice(0, 2),
  { to: '/admin/admins', label: '管理员账号', icon: '👑' },
  ...MENU.slice(3),
]

export default function AdminLayout() {
  const { user, logout } = useAuthStore()
  const navigate = useNavigate()
  const isSuper = user?.role === 'superadmin'
  const menu = isSuper ? SUPER_MENU : MENU

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {/* 后台专属侧边栏 */}
      <aside className="admin-sidebar" aria-label="后台导航">
        <div className="admin-sidebar__head">
          <span className="admin-sidebar__logo">{isSuper ? '👑' : '🛡️'}</span>
          <div>
            <div className="admin-sidebar__title">{isSuper ? 'ChemGuard 超级后台' : 'ChemGuard 后台'}</div>
            <div className="admin-sidebar__sub">{isSuper ? '跨校治理中心 · 全局视角' : '系统治理中心'}</div>
          </div>
        </div>

        <nav className="admin-sidebar__nav">
          {menu.map((m) => (
            <NavLink
              key={m.to}
              to={m.to}
              end={m.end}
              className={({ isActive }) => (isActive ? 'admin-nav active' : 'admin-nav')}
            >
              <span>{m.icon}</span>
              {m.label}
            </NavLink>
          ))}
        </nav>

        <div className="admin-sidebar__foot">
          <div className="admin-sidebar__who">
            <span className="avatar">{user?.display_name?.[0] || user?.username?.[0] || 'A'}</span>
            <div style={{ minWidth: 0 }}>
              <div className="admin-sidebar__name">{user?.display_name || user?.username}</div>
              <div className="admin-sidebar__role">
                {isSuper ? '超级管理员 · 全部学校' : `管理员 · ${user?.school || '未分配学校'}`}
              </div>
            </div>
          </div>
          <button
            className="admin-sidebar__logout"
            onClick={() => { logout(); navigate('/login') }}
          >
            退出登录
          </button>
        </div>
      </aside>

      {/* 内容区 */}
      <main className="admin-main">
        <Outlet />
      </main>
    </div>
  )
}
