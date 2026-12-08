"""Console API (WP27): the JSON the main UI (`web/`) speaks. Mounted at /api/v1. Every handler gets tenant, role and
actor from the session (A3), never from the body, and calls the same service functions the rest of the system uses:
there is no second way to approve a draft, move a skill or pause a sandbox."""
from fastapi import APIRouter

from cortex_leads.console import (
    ai_settings,
    assistant,
    attendance,
    audit,
    catalog,
    classes,
    customer_data,
    google,
    grading,
    inbox,
    lesson_notes,
    lesson_quiz,
    lessons,
    materials,
    mfa,
    notices,
    people,
    picker,
    practice,
    progress,
    recovery,
    sandboxes,
    session,
    sessions,
    settings,
    schedule,
    skills,
    sources,
    students,
    team,
    templates,
    terms,
    tools,
)

router = APIRouter()
for part in (session, mfa, inbox, audit, team, lessons, grading, google, classes, settings, recovery, customer_data, catalog, templates, picker, progress, lesson_notes, lesson_quiz, sessions, students, materials, ai_settings, attendance, terms, people, practice, schedule, notices):
    router.include_router(part.router)

# "Vận hành AI" (DESIGN 2026-12-07): the skills, tools, sources, assistant and sandbox pages' API. Paused: mounted by `app.create_app` only when
# CL_AI_OPS_API is on. Skills are tuned in Cài đặt AI (`ai_settings`) now; the modules stay, and so does every service function they call.
ai_ops_router = APIRouter()
for part in (skills, sandboxes, assistant, sources, tools):
    ai_ops_router.include_router(part.router)
