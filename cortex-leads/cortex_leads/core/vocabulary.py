"""Structural vocabulary only. Business words (intents, reason codes, fact kinds, roles) live in
the sandbox's domain pack (DESIGN A6)."""
EVENT_TYPES = {
    "customer.message",
    "staff.reply",
    "conversation.silent",
    "conversation.awaiting_reply",  # WP16: customer finished a turn nobody answered
    "conversation.promised_date_reached",
    "conversation.outcome",
    "deal.updated",
    "draft.expired",
    "lesson.recorded",  # WP31: a recording reached a lesson_recap sandbox
    "lesson.student_notes",  # WP55: a finished lesson's transcript is read again for what the teacher said to each student
    "lesson.quiz",  # WP61: a teacher asked for questions to put inside a lesson's recording
    "lesson.voice",  # WP61c: a student answered a question inside a recording by speaking, and it is to be graded
    "submission.turned_in",  # WP33: a student handed work in on Classroom
    "assignment.requested",  # WP33: a teacher asked for an assignment to be drafted
}
# DESIGN A9: `send_to_customer` is only valid for a skill whose send_policy allows auto (loader lint).
OUTPUT_KINDS = {"draft_for_staff", "send_to_customer", "staff_task", "owner_digest", "lesson_recap", "grade_proposal", "assignment_draft", "student_notes", "lesson_quiz", "none"}
# Fact kinds every domain has; a pack adds its own via `fact_kinds`.
CORE_FACT_KINDS = {"promised_date", "outcome", "offchannel"}

SLOT_CATEGORY = "lich_hoc_thu"  # catalog rows of this category are trial-class slots: start = valid_until (WP18)
