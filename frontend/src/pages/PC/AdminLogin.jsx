import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { login } from '../../api/auth'
import useAuthStore from '../../store/authStore'

/**
 * 后台管理系统 · 独立登录页（管理员 / 超级管理员）。
 *
 * 与普通登录页 /login 分开：后台账号从专属入口登录，登录后校验角色，
 * 学生/教师一律拒绝，避免误入后台。
 */
export default function AdminLogin() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { setAuth } = useAuthStore()
  const navigate = useNavigate()

  const submit = async (e, u, p) => {
    e?.preventDefault()
    const account = u ?? username
    const pwd = p ?? password
    if (!account.trim() || !pwd) {
      setError('请输入用户名和密码')
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await login(account.trim(), pwd)
      if (!['admin', 'superadmin'].includes(data.user?.role)) {
        setError('该账号不是管理员，无法进入后台管理系统。')
        return
      }
      setAuth(data.token, data.user)
      navigate('/admin', { replace: true })
    } catch (err) {
      setError(err.message || '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="admin-login">
      <div className="admin-login__box">
        <div className="admin-login__brand">
          <span className="admin-login__logo">🛡️</span>
          <div>
            <h1 className="admin-login__name">ChemGuard 后台</h1>
            <div className="admin-login__sub">系统治理中心 · 管理员 / 超级管理员</div>
          </div>
        </div>

        <form onSubmit={submit} className="admin-login__form">
          <div>
            <label className="admin-login__label">后台账号</label>
            <input
              className="admin-login__input"
              placeholder="管理员 / 超级管理员账号"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoFocus
            />
          </div>
          <div>
            <label className="admin-login__label">密码</label>
            <input
              className="admin-login__input"
              type="password"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && <div className="admin-login__error">{error}</div>}
          <button className="admin-login__btn" disabled={loading}>
            {loading ? '登录中…' : '进入后台'}
          </button>
        </form>

        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button className="btn-outline chip-btn" style={{ flex: 1 }} onClick={(e) => submit(e, 'superadmin', '123456')}>👑 超级管理员</button>
          <button className="btn-outline chip-btn" style={{ flex: 1 }} onClick={(e) => submit(e, 'admin', 'admin123')}>🛡️ 一中管理员</button>
          <button className="btn-outline chip-btn" style={{ flex: 1 }} onClick={(e) => submit(e, 'admin2', '123456')}>🏫 二中管理员</button>
        </div>

        <div className="admin-login__foot">
          <Link to="/login">← 返回学生/教师登录</Link>
        </div>
      </div>
    </div>
  )
}
