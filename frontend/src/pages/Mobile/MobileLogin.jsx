import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { login } from '../../api/auth'
import useAuthStore from '../../store/authStore'
import '../../styles/mobile-login.css'

// 移动端受保护路径前缀：登录成功后若有 from 且命中这些前缀，则跳回原页面
const MOBILE_PREFIX = '/m/'

export default function MobileLogin() {
  const [username, setUsername] = useState('student')
  const [password, setPassword] = useState('123456')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { setAuth } = useAuthStore()
  const navigate = useNavigate()
  const location = useLocation()

  const submit = async (u, p) => {
    setLoading(true)
    setError('')
    try {
      const data = await login(u, p)
      if (data.user?.role === 'admin') {
        setError('管理员请通过电脑端「管理员后台」登录。')
        return
      }
      setAuth(data.token, data.user)
      const role = data.user?.role
      const home = role === 'student' ? '/nexus' : '/dashboard'
      const from = location.state?.from
      // 从手机端页面（/m/ar、/m/vision 等）被拦下来的，登录后跳回原页面
      if (from && from.pathname && from.pathname.startsWith(MOBILE_PREFIX)) {
        navigate(from.pathname, { replace: true })
      } else {
        navigate(home, { replace: true })
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const onSubmit = (e) => {
    e.preventDefault()
    submit(username, password)
  }

  return (
    <div className="mlogin">
      <div className="mlogin__bg" />

      <div className="mlogin__body">
        {/* 品牌 */}
        <header className="mlogin__brand">
          <span className="mlogin__logo">⚡</span>
          <div>
            <h1 className="mlogin__name">ChemGuard</h1>
            <div className="mlogin__sub">化学实验安全守护</div>
          </div>
        </header>

        <div className="mlogin__hero">
          <h2 className="mlogin__title">让每一次实验，都先避开危险</h2>
          <p className="mlogin__desc">手机端 · 扫码进入 AR 安全识别与摄像头纠错</p>
        </div>

        {/* 登录卡片 */}
        <div className="mlogin__card">
          <form onSubmit={onSubmit} className="mlogin__form">
            <label className="mlogin__label">用户名</label>
            <input
              className="mlogin__input"
              placeholder="请输入用户名"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
            />

            <label className="mlogin__label">密码</label>
            <input
              className="mlogin__input"
              type="password"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />

            {error && <div className="mlogin__error">{error}</div>}

            <button className="mlogin__submit" disabled={loading} type="submit">
              {loading ? '登录中…' : '登 录'}
            </button>
          </form>

          <div className="mlogin__divider" />

          <div className="mlogin__quick-label">一键体验</div>
          <div className="mlogin__quick">
            <button type="button" className="mlogin__chip" onClick={() => submit('student', '123456')}>
              🎓 学生
            </button>
            <button type="button" className="mlogin__chip" onClick={() => submit('teacher', '123456')}>
              🧑‍🏫 教师
            </button>
          </div>
        </div>

        <footer className="mlogin__foot">© ChemGuard · 化学实验安全培训 v2.0</footer>
      </div>
    </div>
  )
}
