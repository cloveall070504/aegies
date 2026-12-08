import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { login } from '../../api/auth'
import useAuthStore from '../../store/authStore'

/**
 * 后台管理系统 · 独立登录页（仅管理员）。
 *
 * 与普通登录页 /login 分开：管理员从专属入口登录，登录后校验角色，
 * 非 admin 一律拒绝，避免学生/教师误入后台。
 */
export default function AdminLogin() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { setAuth } = useAuthStore()
  const navigate = useNavigate()

  const submit = async (e) => {
    e.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入用户名和密码')
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await login(username.trim(), password)
      if (data.user?.role !== 'admin') {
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
            <div className="admin-login__sub">系统治理中心 · 仅限管理员</div>
          </div>
        </div>

        <form onSubmit={submit} className="admin-login__form">
          <div>
            <label className="admin-login__label">管理员账号</label>
            <input
              className="admin-login__input"
              placeholder="请输入管理员账号"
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

        <div className="admin-login__foot">
          <Link to="/login">← 返回学生/教师登录</Link>
        </div>
      </div>
    </div>
  )
}
