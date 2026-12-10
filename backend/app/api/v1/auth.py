"""认证接口：登录/注册/当前用户/用户管理（admin）。"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_roles
from app.core.security import create_access_token, hash_password, verify_password
from app.database import get_db
from app.models.user import User
from app.schemas import (
    LoginRequest,
    RegisterRequest,
    UserCreateRequest,
    UserUpdateRequest,
)
from app.utils.response import fail, ok

router = APIRouter(prefix="/auth", tags=["认证"])

# 允许分配的角色白名单
ROLE_CHOICES = {"student", "teacher", "admin", "superadmin"}
# 普通管理员只能分配的角色（不能创建管理员/超管）
ADMIN_ASSIGNABLE = {"student", "teacher"}


def _role_invalid(role: str) -> bool:
    return role not in ROLE_CHOICES


def _scope_query(q, actor: User, school: str = ""):
    """按角色收窄数据范围：superadmin 看全部（可按 school 筛），其他角色只能看本校。"""
    if actor.role == "superadmin":
        if school:
            q = q.filter(User.school == school)
        return q
    # admin/teacher 只能看自己学校；school 为空的旧账号只能看 school 为空的
    return q.filter(User.school == (actor.school or ""))


def _can_manage(actor: User, target: User) -> bool:
    """判断 actor 能否管理 target 账号。"""
    if actor.role == "superadmin":
        return True
    # admin 只能管理本校的 student/teacher，不能碰 admin/superadmin
    if target.role in ("admin", "superadmin"):
        return False
    return target.school == (actor.school or "")


@router.post("/login")
def login(req: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == req.username).first()
    if not user or not verify_password(req.password, user.password_hash):
        return fail("用户名或密码错误", code=401)
    # 账号被停用（is_active=False）时禁止登录，且不提示具体原因（避免枚举账号状态）
    if user.is_active is False:
        return fail("账号已停用，请联系管理员", code=403)
    token = create_access_token(user.id, user.role)
    return ok({"token": token, "user": user.to_dict()})


@router.post("/register")
def register(req: RegisterRequest, db: Session = Depends(get_db)):
    if db.query(User).filter(User.username == req.username).first():
        return fail("用户名已存在", code=409)
    user = User(
        username=req.username,
        password_hash=hash_password(req.password),
        role="student",  # 自注册强制为学生，管理员角色只能由后台分配
        school=req.school,
        department=req.department,
        phone=req.phone,
        display_name=req.display_name,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id, user.role)
    return ok({"token": token, "user": user.to_dict()}, message="注册成功")


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return ok(user.to_dict())


# ===================== 用户管理（仅 admin） =====================

@router.get("/users")
def list_users(
    role: str = "",
    keyword: str = "",
    school: str = "",
    page: int = 1,
    page_size: int = 20,
    actor: User = Depends(require_roles("admin", "superadmin")),
    db: Session = Depends(get_db),
):
    """用户列表：superadmin 跨校（可按 school 筛）；admin 仅本校。"""
    q = _scope_query(db.query(User), actor, school)
    if role:
        q = q.filter(User.role == role)
    if keyword:
        like = f"%{keyword}%"
        q = q.filter(User.username.ilike(like) | User.display_name.ilike(like))
    total = q.count()
    rows = (
        q.order_by(User.id)
        .offset((max(page, 1) - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return ok({
        "items": [u.to_dict() for u in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    })


@router.get("/schools")
def list_schools(
    actor: User = Depends(require_roles("superadmin")),
    db: Session = Depends(get_db),
):
    """超级管理员：列出所有学校及每校管理员数量（管理员管理页用）。"""
    rows = (
        db.query(User.school, func.count(User.id))
        .filter(User.role != "superadmin", User.school != "")
        .group_by(User.school)
        .all()
    )
    return ok([{"school": r[0], "user_count": r[1]} for r in rows])


@router.post("/users")
def create_user(
    req: UserCreateRequest,
    actor: User = Depends(require_roles("admin", "superadmin")),
    db: Session = Depends(get_db),
):
    """创建用户：superadmin 可建任意角色/学校；admin 只能建本校 student/teacher。"""
    if _role_invalid(req.role):
        return fail("角色非法", code=400)
    # 角色权限：只有 superadmin 能创建 admin/superadmin
    if req.role in ("admin", "superadmin") and actor.role != "superadmin":
        return fail("仅超级管理员可创建管理员账号", code=403)
    if not req.username or not req.password:
        return fail("用户名与密码必填", code=400)
    if len(req.password) < 6:
        return fail("密码至少 6 位", code=400)
    if db.query(User).filter(User.username == req.username).first():
        return fail("用户名已存在", code=409)
    # 学校归属：admin 强制归自己学校（忽略传入 school），superadmin 用传入值
    school = req.school if actor.role == "superadmin" else (actor.school or "")
    user = User(
        username=req.username,
        password_hash=hash_password(req.password),
        role=req.role,
        school=school,
        department=req.department,
        phone=req.phone,
        display_name=req.display_name,
        is_active=req.is_active,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return ok(user.to_dict(), message="创建成功")


@router.put("/users/{uid}")
def update_user(
    uid: int,
    req: UserUpdateRequest,
    actor: User = Depends(require_roles("admin", "superadmin")),
    db: Session = Depends(get_db),
):
    """更新用户：superadmin 可改任意账号；admin 只能改本校 student/teacher。"""
    user = db.query(User).filter(User.id == uid).first()
    if not user:
        return fail("用户不存在", code=404)
    if not _can_manage(actor, user):
        return fail("无权管理该账号（跨校或管理员账号需超级管理员操作）", code=403)
    if req.role is not None:
        if _role_invalid(req.role):
            return fail("角色非法", code=400)
        # 只有 superadmin 能把账号改成 admin/superadmin
        if req.role in ("admin", "superadmin") and actor.role != "superadmin":
            return fail("仅超级管理员可分配管理员角色", code=403)
        user.role = req.role
    if req.password is not None:
        if len(req.password) < 6:
            return fail("密码至少 6 位", code=400)
        user.password_hash = hash_password(req.password)
    # 学校归属：只有 superadmin 能改 school
    if req.school is not None and actor.role == "superadmin":
        user.school = req.school
    if req.department is not None:
        user.department = req.department
    if req.display_name is not None:
        user.display_name = req.display_name
    if req.is_active is not None:
        user.is_active = req.is_active
    db.commit()
    db.refresh(user)
    return ok(user.to_dict(), message="更新成功")


@router.delete("/users/{uid}")
def delete_user(
    uid: int,
    actor: User = Depends(require_roles("admin", "superadmin")),
    db: Session = Depends(get_db),
):
    """删除用户：superadmin 可删任意（含管理员）；admin 只能删本校 student/teacher。"""
    if uid == actor.id:
        return fail("不能删除当前登录的自己", code=400)
    user = db.query(User).filter(User.id == uid).first()
    if not user:
        return fail("用户不存在", code=404)
    if not _can_manage(actor, user):
        return fail("无权删除该账号（跨校或管理员账号需超级管理员操作）", code=403)
    if user.role == "admin":
        admin_count = db.query(User).filter(User.role == "admin").count()
        if admin_count <= 1:
            return fail("不能删除最后一个管理员", code=400)
    db.delete(user)
    db.commit()
    return ok(message="删除成功")
