import { useEffect, useState } from 'react'
import { createUser, deleteUser, listSchools, listUsers, updateUser } from '../api/auth'
import useAuthStore from '../store/authStore'

/**
 * 账号管理：严格逐级负责——超管管管理员、管理员管教师、教师管学生。
 * 每一级只能看到/操作下一级账号，且非超管强制限定本校。
 */

const TARGET_ROLE = { superadmin: 'admin', admin: 'teacher', teacher: 'student' }
const ROLE_BADGE = {
  superadmin: { label: '超级管理员', color: '#a855f7', bg: 'rgba(168,85,247,0.16)' },
  admin: { label: '管理员', color: '#f59e0b', bg: 'rgba(245,158,11,0.16)' },
  teacher: { label: '教师', color: '#3b82f6', bg: 'rgba(59,130,246,0.16)' },
  student: { label: '学生', color: '#10b981', bg: 'rgba(16,185,129,0.16)' },
}

export default function UserManagement() {
  const myRole = useAuthStore((s) => s.user?.role)
  const mySchool = useAuthStore((s) => s.user?.school) || ''
  const isSuper = myRole === 'superadmin'
  const targetRole = TARGET_ROLE[myRole] || ''
  const targetMeta = ROLE_BADGE[targetRole] || ROLE_BADGE.student

  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [school, setSchool] = useState('')
  const [schools, setSchools] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ username: '', password: '', school: '', display_name: '', department: '' })

  useEffect(() => {
    if (!isSuper) return
    listSchools().then((d) => setSchools(Array.isArray(d) ? d : [])).catch(() => {})
  }, [isSuper])

  const load = async (over = {}) => {
    setLoading(true)
    setError('')
    try {
      const d = await listUsers({
        role: targetRole,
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

  const openCreate = () => {
    setEditing(null)
    setForm({ username: '', password: '', school: isSuper ? school : mySchool, display_name: '', department: '' })
    setShowForm(true)
  }

  const openEdit = (u) => {
    setEditing(u)
    setForm({ username: u.username, password: '', school: u.school || '', display_name: u.display_name || '', department: u.department || '' })
    setShowForm(true)
  }

  const submit = async () => {
    setError('')
    try {
      if (editing) {
        const payload = { display_name: form.display_name, department: form.department }
        if (form.password) payload.password = form.password
        if (isSuper) payload.school = form.school
        await updateUser(editing.id, payload)
      } else {
        if (!form.username || !form.password) return setError('用户名与密码必填')
        if (form.password.length < 6) return setError('密码至少 6 位')
        if (isSuper && !form.school) return setError('请选择所属学校')
        await createUser({
          username: form.username, password: form.password, role: targetRole,
          school: isSuper ? form.school : mySchool,
          display_name: form.display_name, department: form.department, is_active: true,
        })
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
    if (!window.confirm(`确认删除${targetMeta.label}「${u.username}」？`)) return
    try {
      await deleteUser(u.id)
      await load()
    } catch (e) { setError(e.message) }
  }

  const scopeTip = isSuper
    ? '当前为超级管理员：可跨校管理所有管理员账号（创建 / 改密 / 停用 / 删除）。'
    : `当前为「${mySchool || '未分配学校'}」${myRole === 'admin' ? '管理员' : '教师'}：仅能管理本校${targetMeta.label}账号。`

  return (
    <div>
      <div className="toolbar">
        <span style={{ fontSize: 12, fontWeight: 700, color: targetMeta.color, background: targetMeta.bg, borderRadius: 999, padding: '4px 12px' }}>
          管理对象：{targetMeta.label}
        </span>
        {isSuper && (
          <select
            className="select"
            style={{ maxWidth: 180 }}
            value={school}
            onChange={(e) => { const v = e.target.value; setSchool(v); load({ school: v }) }}
          >
            <option value="">全部学校</option>
            {schools.map((s) => <option key={s.school} value={s.school}>{s.school}（{s.user_count}）</option>)}
          </select>
        )}
        <input className="input" style={{ maxWidth: 200 }} placeholder="搜索用户名/姓名" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        <button className="btn-outline" onClick={load}>查询</button>
        <button className="btn" onClick={openCreate}>+ 新建{targetMeta.label}</button>
        <span className="muted" style={{ marginLeft: 'auto' }}>共 {total} 人</span>
      </div>
      <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>{scopeTip}</div>
      {error && <div className="alert alert-error">{error}</div>}

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'var(--bg-soft)', textAlign: 'left' }}>
              <th style={{ padding: '10px 14px' }}>用户名</th>
              <th style={{ padding: '10px 14px' }}>姓名</th>
              {isSuper && <th style={{ padding: '10px 14px' }}>所属学校</th>}
              <th style={{ padding: '10px 14px' }}>部门</th>
              <th style={{ padding: '10px 14px' }}>角色</th>
              <th style={{ padding: '10px 14px' }}>状态</th>
              <th style={{ padding: '10px 14px', textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={isSuper ? 7 : 6} className="muted" style={{ padding: 24, textAlign: 'center' }}>{loading ? '加载中…' : `暂无${targetMeta.label}账号`}</td></tr>
            )}
            {rows.map((u) => {
              const rb = ROLE_BADGE[u.role] || ROLE_BADGE.student
              return (
                <tr key={u.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ padding: '10px 14px', fontWeight: 600 }}>{u.username}</td>
                  <td style={{ padding: '10px 14px' }}>{u.display_name || '—'}</td>
                  {isSuper && <td style={{ padding: '10px 14px' }} className="muted">{u.school || '—'}</td>}
                  <td style={{ padding: '10px 14px' }} className="muted">{u.department || '—'}</td>
                  <td style={{ padding: '10px 14px' }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: rb.color, background: rb.bg, borderRadius: 999, padding: '3px 10px' }}>{rb.label}</span>
                  </td>
                  <td style={{ padding: '10px 14px' }}>
                    <span style={{ fontSize: 12, color: u.is_active === false ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>{u.is_active === false ? '已停用' : '正常'}</span>
                  </td>
                  <td style={{ padding: '10px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn-outline chip-btn" onClick={() => openEdit(u)}>改密/编辑</button>
                    <button className="btn-outline chip-btn" onClick={() => toggleActive(u)}>{u.is_active === false ? '启用' : '停用'}</button>
                    <button className="btn-outline chip-btn" style={{ color: 'var(--red)' }} onClick={() => remove(u)}>删除</button>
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
            <h3 style={{ marginTop: 0 }}>{editing ? `编辑${targetMeta.label} · ${editing.username}` : `新建${targetMeta.label}`}</h3>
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
              <label className="muted" style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>部门 / 班级</label>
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
