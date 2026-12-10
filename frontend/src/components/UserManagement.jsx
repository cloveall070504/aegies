import { useEffect, useState } from 'react'
import { createUser, deleteUser, listSchools, listUsers, updateUser } from '../api/auth'
import useAuthStore from '../store/authStore'

/**
 * 用户管理：superadmin 跨校管所有账号；admin 只能管本校 teacher/student。
 * manageAdmins=true 时固定筛选管理员，作为超级管理员的专属入口。
 */

const ROLE_BADGE = {
  superadmin: { label: '超级管理员', color: '#a855f7', bg: 'rgba(168,85,247,0.16)' },
  admin: { label: '管理员', color: '#f59e0b', bg: 'rgba(245,158,11,0.16)' },
  teacher: { label: '教师', color: '#3b82f6', bg: 'rgba(59,130,246,0.16)' },
  student: { label: '学生', color: '#10b981', bg: 'rgba(16,185,129,0.16)' },
}

export default function UserManagement({ manageAdmins = false }) {
  const myRole = useAuthStore((s) => s.user?.role)
  const mySchool = useAuthStore((s) => s.user?.school) || ''
  const isSuper = myRole === 'superadmin'

  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [role, setRole] = useState(manageAdmins ? 'admin' : '')
  const [keyword, setKeyword] = useState('')
  const [school, setSchool] = useState('')
  const [schools, setSchools] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ username: '', password: '', role: 'student', school: '', display_name: '', department: '' })

  useEffect(() => {
    if (!isSuper) return
    listSchools().then((d) => setSchools(Array.isArray(d) ? d : [])).catch(() => {})
  }, [isSuper])

  const load = async (over = {}) => {
    setLoading(true)
    setError('')
    try {
      const d = await listUsers({
        role: over.role ?? role,
        keyword: over.keyword ?? keyword,
        school: over.school ?? school,
        page: 1,
        page_size: 50,
      })
      setRows(d.items || [])
      setTotal(d.total || 0)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const canManage = (u) => isSuper || (u.role !== 'admin' && u.role !== 'superadmin' && (u.school || '') === mySchool)

  const openCreate = () => {
    setEditing(null)
    setForm({
      username: '', password: '', role: manageAdmins ? 'admin' : 'student',
      school: isSuper ? school : mySchool, display_name: '', department: '',
    })
    setShowForm(true)
  }

  const openEdit = (u) => {
    setEditing(u)
    setForm({
      username: u.username, password: '', role: u.role, school: u.school || '',
      display_name: u.display_name || '', department: u.department || '',
    })
    setShowForm(true)
  }

  const submit = async () => {
    setError('')
    try {
      if (editing) {
        const payload = { role: form.role, display_name: form.display_name, department: form.department }
        if (form.password) payload.password = form.password
        if (isSuper) payload.school = form.school
        await updateUser(editing.id, payload)
      } else {
        if (!form.username || !form.password) return setError('用户名与密码必填')
        if (form.password.length < 6) return setError('密码至少 6 位')
        if (isSuper && !form.school) return setError('请选择所属学校')
        await createUser({ ...form, is_active: true })
      }
      setShowForm(false)
      await load()
    } catch (e) {
      setError(e.message)
    }
  }

  const toggleActive = async (u) => {
    try {
      await updateUser(u.id, { is_active: !u.is_active })
      await load()
    } catch (e) { setError(e.message) }
  }

  const remove = async (u) => {
    if (!window.confirm(`确认删除用户「${u.username}」？`)) return
    try {
      await deleteUser(u.id)
      await load()
    } catch (e) { setError(e.message) }
  }

  const roleOptions = manageAdmins
    ? [['admin', '管理员']]
    : [['student', '学生'], ['teacher', '教师'], ...(isSuper ? [['admin', '管理员']] : [])]

  return (
    <div>
      <div className="toolbar">
        {manageAdmins ? (
          <span className="badge" style={{ background: 'rgba(168,85,247,0.16)', color: '#a855f7' }}>👑 管理员账号管理</span>
        ) : (
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">全部角色</option>
            <option value="superadmin">超级管理员</option>
            <option value="admin">管理员</option>
            <option value="teacher">教师</option>
            <option value="student">学生</option>
          </select>
        )}
        {isSuper && (
          <select
            className="select"
            style={{ maxWidth: 180 }}
            value={school}
            onChange={(e) => { const v = e.target.value; setSchool(v); load({ school: v }) }}
          >
            <option value="">全部学校</option>
            {schools.map((s) => (
              <option key={s.school} value={s.school}>{s.school}（{s.user_count}）</option>
            ))}
          </select>
        )}
        <input className="input" style={{ maxWidth: 200 }} placeholder="搜索用户名/姓名" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        <button className="btn-outline" onClick={load}>查询</button>
        <button className="btn" onClick={openCreate}>{manageAdmins ? '+ 新建管理员' : '+ 新建用户'}</button>
        <span className="muted" style={{ marginLeft: 'auto' }}>共 {total} 人</span>
      </div>
      <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
        {isSuper
          ? '当前为超级管理员：可跨校查看与管理所有管理员、教师、学生账号。'
          : `当前为「${mySchool || '未分配学校'}」管理员：仅能管理本校教师/学生账号，管理员账号需超级管理员操作。`}
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'var(--bg-soft)', textAlign: 'left' }}>
              <th style={{ padding: '10px 14px' }}>用户名</th>
              <th style={{ padding: '10px 14px' }}>姓名</th>
              <th style={{ padding: '10px 14px' }}>所属学校</th>
              <th style={{ padding: '10px 14px' }}>部门</th>
              <th style={{ padding: '10px 14px' }}>角色</th>
              <th style={{ padding: '10px 14px' }}>状态</th>
              <th style={{ padding: '10px 14px', textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={7} className="muted" style={{ padding: 24, textAlign: 'center' }}>{loading ? '加载中…' : '暂无用户'}</td></tr>
            )}
            {rows.map((u) => {
              const rb = ROLE_BADGE[u.role] || ROLE_BADGE.student
              const ok = canManage(u)
              return (
                <tr key={u.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ padding: '10px 14px', fontWeight: 600 }}>{u.username}</td>
                  <td style={{ padding: '10px 14px' }}>{u.display_name || '—'}</td>
                  <td style={{ padding: '10px 14px' }} className="muted">{u.school || '—'}</td>
                  <td style={{ padding: '10px 14px' }} className="muted">{u.department || '—'}</td>
                  <td style={{ padding: '10px 14px' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: rb.color, background: rb.bg, borderRadius: 999, padding: '3px 10px' }}>{rb.label}</span>
                  </td>
                  <td style={{ padding: '10px 14px' }}>
                    <span style={{ fontSize: 12, color: u.is_active === false ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>{u.is_active === false ? '已停用' : '正常'}</span>
                  </td>
                  <td style={{ padding: '10px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {ok ? (
                      <>
                        <button className="btn-outline chip-btn" onClick={() => openEdit(u)}>编辑</button>
                        <button className="btn-outline chip-btn" onClick={() => toggleActive(u)}>{u.is_active === false ? '启用' : '停用'}</button>
                        <button className="btn-outline chip-btn" style={{ color: 'var(--red)' }} onClick={() => remove(u)}>删除</button>
                      </>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>需超级管理员操作</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="modal-mask" onClick={() => setShowForm(false)}>
          <div className="card" style={{ width: 420, maxWidth: '92%' }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{editing ? `编辑用户 · ${editing.username}` : (manageAdmins ? '新建管理员' : '新建用户')}</h3>
            {!editing && (
              <div style={{ marginBottom: 10 }}>
                <label className="muted" style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>用户名</label>
                <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
              </div>
            )}
            <div style={{ marginBottom: 10 }}>
              <label className="muted" style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>密码{editing ? '（留空=不修改）' : ''}</label>
              <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </div>
            {!manageAdmins && (
              <div style={{ marginBottom: 10 }}>
                <label className="muted" style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>角色</label>
                <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {roleOptions.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
              </div>
            )}
            <div style={{ marginBottom: 10 }}>
              <label className="muted" style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>所属学校{isSuper ? '' : '（自动归属本校）'}</label>
              {isSuper ? (
                <input className="input" list="school-options" placeholder="如：第一中学" value={form.school} onChange={(e) => setForm({ ...form, school: e.target.value })} />
              ) : (
                <input className="input" value={mySchool} disabled />
              )}
              {isSuper && (
                <datalist id="school-options">
                  {schools.map((s) => <option key={s.school} value={s.school} />)}
                </datalist>
              )}
            </div>
            <div style={{ marginBottom: 10 }}>
              <label className="muted" style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>姓名</label>
              <input className="input" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label className="muted" style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>部门</label>
              <input className="input" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn-outline" onClick={() => setShowForm(false)}>取消</button>
              <button className="btn" onClick={submit}>{editing ? '保存' : '创建'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
