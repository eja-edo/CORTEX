"""Signing a student in to the student page (WP58a, docs/PHIEU-hocsinh.md). Apart from the console on purpose, like the platform admin page:
its own signing key, its own cookie that only `/api/student` receives, its own CSRF key. A console token does not decode here and a student
token does not decode there (S4).

A student signs in with Google and nothing else: no password is ever kept. Only a student the owner added (Nhân viên & quyền, WP60) gets in:
the account is found by Google's `sub`, the first time by the verified address. `sub` is also what the roster carries (`student.user_ref`,
Classroom's userId: the same Google account id; checked on a real course in WP58-0). The student's identity is in the token and only there (S1): every request reads the
`student_login` row again, so a locked student or a sign-out is felt at once.

The id token comes straight from Google's token endpoint over TLS in answer to our own code exchange, so it is read, not verified by
signature (as `connectors.google_accounts` does); its audience, issuer and our nonce are still checked."""
import base64
import hashlib
import hmac
import json
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlencode, urlsplit
from uuid import UUID

import jwt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import func, select, text, update

from cortex_leads.audit import context as audit_context
from cortex_leads.config import get_settings
from cortex_leads.connectors import google_accounts
from cortex_leads.connectors.google_auth import AUTH_URL
from cortex_leads.db import models as m
from cortex_leads.db.session import system_session, tenant_session

COOKIE = "cl_student"
PATH = "/api/student"
CHOICE_COOKIE = "cl_student_choice"
CHOICE_PATH = "/api/student/auth"
CALLBACK_PATH = "/api/student/auth/callback"
PAGE = "/app/student"
ISS = "cortex-leads"
AUD = "student"
SCOPES = ["openid", "email", "profile"]
STATE_TTL_S = 600
CHOICE_TTL = timedelta(minutes=10)
IDLE = timedelta(days=7)  # a student who comes back within a week stays signed in
ABSOLUTE = timedelta(days=30)  # and signs in with Google again at least once a month
UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
# Where on the student page to land after Google: a page of it (a class, a lesson in it, practice), from a link the student followed (a Classroom post).
# Only a plain path with a plain query; it is always put after `PAGE` on our own site, so it can never send the student anywhere else.
RETURN = re.compile(r"/(classes/[0-9a-f-]{36}|practice(/[0-9a-f-]{36})?)(\?[a-z]+=[A-Za-z0-9_-]{1,64}(&[a-z]+=[A-Za-z0-9_-]{1,64}){0,3})?")


class SignInError(Exception):
    """`.code`: NOT_CONFIGURED | BAD_STATE | EXCHANGE_FAILED | BAD_ID_TOKEN | NO_ACCOUNT (the owner has not added this student)."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _key(label: bytes) -> bytes:
    cfg = get_settings()
    return hashlib.sha256(label + (cfg.JWT_SECRET or cfg.CONNECTOR_SECRET_KEY).encode()).digest()


def _fernet() -> Fernet:
    return Fernet(get_settings().CONNECTOR_SECRET_KEY)


def site() -> str:
    """The public address of this server (scheme and host only), where Google sends the student back and where the page lives."""
    s = get_settings()
    if not s.PUBLIC_BASE_URL:
        raise SignInError("NOT_CONFIGURED")
    base = urlsplit(s.PUBLIC_BASE_URL)
    return f"{base.scheme}://{base.netloc}"


def client() -> tuple[str, str, str]:
    """(client id, secret, redirect uri). The student page's own OAuth client when both are set, else the deployment's one: a client of its own
    keeps the students' sign-in apart from the teachers' Drive and Classroom (its own secret, its own redirect address)."""
    s = get_settings()
    cid, secret = (s.STUDENT_GOOGLE_CLIENT_ID, s.STUDENT_GOOGLE_CLIENT_SECRET) if s.STUDENT_GOOGLE_CLIENT_ID and s.STUDENT_GOOGLE_CLIENT_SECRET \
        else (s.GOOGLE_OAUTH_CLIENT_ID, s.GOOGLE_OAUTH_CLIENT_SECRET)
    if not (cid and secret):
        raise SignInError("NOT_CONFIGURED")
    return cid, secret, site() + CALLBACK_PATH


# --- the trip to Google ----------------------------------------------------------------------------------------------------------------------
def safe_return(path: str | None) -> str:
    """The page to come back to, or "" (the student's classes) for anything that is not plainly one of ours."""
    return path if path and len(path) <= 300 and RETURN.fullmatch(path) else ""


def begin(back: str | None = None) -> str:
    """Where to send the student. `state` carries the PKCE verifier, the nonce and the page to come back to, sealed, for ten minutes: the
    callback needs no cookie."""
    client_id, _, redirect = client()
    verifier, nonce = secrets.token_urlsafe(48), secrets.token_urlsafe(24)
    state = _fernet().encrypt(json.dumps({"p": "student", "v": verifier, "n": nonce, "r": safe_return(back)}).encode()).decode()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    # No refresh token is asked for (no `access_type=offline`): the page only needs to know who the student is, once.
    return AUTH_URL + "?" + urlencode({"client_id": client_id, "redirect_uri": redirect, "response_type": "code", "scope": " ".join(SCOPES),
                                       "state": state, "nonce": nonce, "code_challenge": challenge, "code_challenge_method": "S256",
                                       "prompt": "select_account"})


def read_state(state: str) -> tuple[str, str]:
    try:
        d = json.loads(_fernet().decrypt(state.encode(), ttl=STATE_TTL_S))
        if d.get("p") != "student":  # a console Google state is sealed with the same key: it is not one of ours
            raise ValueError
        return d["v"], d["n"]
    except (InvalidToken, ValueError, KeyError, TypeError):
        raise SignInError("BAD_STATE") from None


def return_of(state: str) -> str:
    """The page the student set out from, checked again on the way back; "" when there is none (or the state is not ours)."""
    try:
        return safe_return(json.loads(_fernet().decrypt(state.encode(), ttl=STATE_TTL_S)).get("r"))
    except (InvalidToken, ValueError, TypeError, AttributeError):
        return ""


@dataclass(frozen=True)
class GoogleUser:
    sub: str
    email: str | None
    name: str | None


def _claims(id_token: str | None) -> dict[str, Any]:
    try:
        body = (id_token or "").split(".")[1]
        out = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if not isinstance(out, dict):
            raise TypeError
        return out
    except (IndexError, ValueError, TypeError):
        raise SignInError("BAD_ID_TOKEN") from None


async def finish(code: str, state: str) -> GoogleUser:
    verifier, nonce = read_state(state)
    client_id, client_secret, redirect = client()
    try:
        tokens = await google_accounts.identity_tokens(client_id, client_secret, code, redirect, verifier)
    except google_accounts.GoogleSetupError:
        raise SignInError("EXCHANGE_FAILED") from None
    c = _claims(tokens.get("id_token"))
    aud = c.get("aud")
    if (aud != client_id and not (isinstance(aud, list) and client_id in aud)) or c.get("iss") not in GOOGLE_ISSUERS or c.get("nonce") != nonce \
            or not c.get("sub"):
        raise SignInError("BAD_ID_TOKEN")
    email = c.get("email") if c.get("email_verified", True) else None  # an address Google has not checked is not one to share files with
    return GoogleUser(str(c["sub"]), email, c.get("name"))


# --- which businesses this account studies in -------------------------------------------------------------------------------------------------
@dataclass(frozen=True)
class Place:
    tenant_id: UUID
    name: str


async def places_of(sub: str, email: str | None = None) -> list[Place]:
    """The businesses that have an account for this Google id, or one the owner made for this (Google-verified) address and nobody has used
    yet (WP60). Asked before any business is known: RLS lets through only those accounts (`student_account_lookup`, `student_invite_lookup`).
    Being on a Classroom roster is not enough: the owner adds the student first."""
    async with system_session() as s:
        await s.execute(text("select set_config('app.login_sub', :v, true)"), {"v": sub})
        await s.execute(text("select set_config('app.login_email', :v, true)"), {"v": (email or "").strip().lower()})
        ids = set((await s.execute(select(m.StudentLogin.tenant_id))).scalars())
        tenants = list((await s.execute(select(m.Tenant).where(m.Tenant.id.in_(ids), m.Tenant.status == "active"))).scalars()) if ids else []
    return sorted((Place(t.id, t.name) for t in tenants), key=lambda p: p.name)


async def _claim(s: Any, who: GoogleUser) -> m.StudentLogin | None:
    """The account the owner made for this address, now that its owner signed in with Google (WP60): it takes the Google id, and so do its
    roster rows. A class where the Classroom roster already has this Google id keeps that row, which takes the account; the row made in
    Cortex goes, so one student is one row (the remarks and grades are on the Classroom row, keyed by the id)."""
    if not who.email:
        return None
    row = (await s.execute(select(m.StudentLogin).where(m.StudentLogin.google_sub.is_(None), func.lower(m.StudentLogin.email) == who.email.strip().lower())
                           .with_for_update())).scalar_one_or_none()
    if row is None:
        return None
    row.google_sub = who.sub
    mine = list((await s.execute(select(m.Student).where(m.Student.login_id == row.id))).scalars())
    for st in mine:
        twin = (await s.execute(select(m.Student).where(m.Student.class_id == st.class_id, m.Student.user_ref == who.sub, m.Student.id != st.id))).scalar_one_or_none()
        if twin is not None:
            name = st.name
            await s.delete(st)
            await s.flush()  # the row made in Cortex goes first: one row per account and class
            twin.login_id = row.id
            twin.name = twin.name or name
        else:
            st.user_ref = who.sub
    return row


async def sign_in(tenant_id: UUID, who: GoogleUser, now: datetime) -> m.StudentLogin:
    """Refreshes the student's account in that business. A locked student stays locked: the caller refuses them."""
    async with tenant_session(tenant_id) as s:
        row = (await s.execute(select(m.StudentLogin).where(m.StudentLogin.google_sub == who.sub).with_for_update())).scalar_one_or_none()
        if row is None:
            row = await _claim(s, who)
        if row is None:
            raise SignInError("NO_ACCOUNT")  # only the owner makes an account
        if row.status == "active":
            row.email, row.display_name = who.email or row.email, who.name or row.display_name
        if row.status == "active":
            row.last_login_at = now
        await s.flush()
        await s.execute(update(m.Student).where(m.Student.user_ref == who.sub, m.Student.login_id.is_(None)).values(login_id=row.id))
        await _audit(s, tenant_id, row, "student.signed_in" if row.status == "active" else "student.refused",
                     "Học sinh đăng nhập cổng học sinh" if row.status == "active" else "Học sinh đã bị khoá thử đăng nhập",
                     "success" if row.status == "active" else "denied")
        s.expunge(row)
        return row


async def _audit(s: Any, tenant_id: UUID, row: m.StudentLogin, action: str, summary: str, result: str = "success") -> None:
    from cortex_leads.audit.service import record
    await record(s, tenant_id, actor=f"student:{row.id}", role="student", category="access", action=action, summary=summary, result=result,
                 obj=("student_login", str(row.id), None))


# --- the choice between businesses (rare: one child at two centres that both use Cortex) ----------------------------------------------------------
def choice_token(who: GoogleUser, places: list[Place], now: datetime) -> str:
    return jwt.encode({"aud": "student-choice", "sub": who.sub, "em": who.email, "nm": who.name, "t": [str(p.tenant_id) for p in places],
                       "exp": int((now + CHOICE_TTL).timestamp())}, _key(b"student-choice|"), algorithm="HS256")


def read_choice(token: str | None) -> tuple[GoogleUser, list[UUID]] | None:
    try:
        c = jwt.decode(token or "", _key(b"student-choice|"), algorithms=["HS256"], audience="student-choice", options={"require": ["sub", "t", "exp"]})
        return GoogleUser(str(c["sub"]), c.get("em"), c.get("nm")), [UUID(x) for x in c["t"]]
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        return None


# --- the token -------------------------------------------------------------------------------------------------------------------------------
@dataclass(frozen=True)
class Claims:
    login_id: UUID
    tenant_id: UUID
    version: int
    auth_time: datetime
    expires_at: datetime


def expiry(auth_time: datetime, now: datetime) -> datetime:
    return min(now + IDLE, auth_time + ABSOLUTE)


def issue(row: m.StudentLogin, auth_time: datetime, now: datetime) -> str:
    return jwt.encode({"iss": ISS, "aud": AUD, "sub": str(row.id), "t": str(row.tenant_id), "ver": row.token_version, "iat": int(now.timestamp()),
                       "exp": int(expiry(auth_time, now).timestamp()), "ac": int(auth_time.timestamp())}, _key(b"student-jwt|"), algorithm="HS256")


def decode(token: str | None, now: datetime) -> Claims | None:
    try:
        p = jwt.decode(token or "", _key(b"student-jwt|"), algorithms=["HS256"], issuer=ISS, audience=AUD,
                       options={"require": ["exp", "iat", "sub", "t", "ver", "ac", "aud"], "verify_exp": False})
        c = Claims(UUID(p["sub"]), UUID(p["t"]), int(p["ver"]), datetime.fromtimestamp(p["ac"], UTC), datetime.fromtimestamp(p["exp"], UTC))
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        return None
    if c.expires_at <= now or c.auth_time + ABSOLUTE <= now:
        return None
    return c


def csrf_for(login_id: UUID, auth_time: datetime) -> str:
    return hmac.new(_key(b"student-csrf|"), f"{login_id}|{int(auth_time.timestamp())}".encode(), hashlib.sha256).hexdigest()[:32]


def set_cookie(response: Response, secure: bool, token: str, now: datetime, expires_at: datetime) -> None:
    response.set_cookie(COOKIE, token, httponly=True, samesite="strict", secure=secure, max_age=max(1, int((expires_at - now).total_seconds())), path=PATH)


def clear_cookies(response: Response) -> None:
    response.delete_cookie(COOKIE, path=PATH)
    response.delete_cookie(CHOICE_COOKIE, path=CHOICE_PATH)


# --- the signed-in student -------------------------------------------------------------------------------------------------------------------
@dataclass
class StudentSession:
    login_id: UUID
    tenant_id: UUID
    google_sub: str
    email: str | None
    name: str | None
    tenant_name: str
    timezone: str
    csrf: str

    @property
    def actor(self) -> str:
        return f"student:{self.login_id}"


def _unauth() -> HTTPException:
    return HTTPException(401, {"code": "STUDENT_SIGNED_OUT", "message": "Phiên đăng nhập đã hết. Hãy đăng nhập lại bằng Google."})


async def student_dep(request: Request, response: Response) -> StudentSession:
    """The one way an endpoint of the student page learns who is asking (S1)."""
    now = datetime.now(UTC)
    c = decode(request.cookies.get(COOKIE), now)
    if c is None:
        raise _unauth()
    async with system_session() as s:
        tenant = await s.get(m.Tenant, c.tenant_id)
    if tenant is None or tenant.status != "active":
        raise _unauth()
    async with tenant_session(c.tenant_id) as s:
        row = await s.get(m.StudentLogin, c.login_id)
    if row is None or row.status != "active" or row.token_version != c.version:
        raise _unauth()
    sess = StudentSession(row.id, row.tenant_id, row.google_sub, row.email, row.display_name, tenant.name, tenant.timezone, csrf_for(row.id, c.auth_time))
    audit_context.current().session_id = f"s:{str(row.id)[:8]}"
    if request.method in UNSAFE and not hmac.compare_digest(request.headers.get("X-CSRF-Token", ""), sess.csrf):
        raise HTTPException(403, {"code": "CSRF", "message": "Thiếu hoặc sai mã CSRF."})
    if c.expires_at - now < IDLE / 2:  # sliding: a student who keeps coming back is not sent to Google every week
        set_cookie(response, request.url.scheme == "https", issue(row, c.auth_time, now), now, expiry(c.auth_time, now))
    return sess


STUDENT = Depends(student_dep)
