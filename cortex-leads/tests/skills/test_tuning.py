"""The business's tuning laid over a shipped skill: bounds hold even if a stored value is out of them."""
from cortex_leads.skills.tuning import check, lay_over, params_of

MAN = {"name": "cau-hoi-trong-video", "limits": {"chunk_chars": 10000, "ask_tries": 2}}


def test_numbers_a_skill_can_be_tuned_on():
    assert params_of("cau-hoi-trong-video", MAN["limits"]) == {"max_cut_s": 300, "chunk_chars": 10000, "ask_tries": 2}
    assert params_of("cham-bai", {"ask_tries": 2}) == {"ask_tries": 2}


def test_check_names_what_is_wrong():
    assert check("cau-hoi-trong-video", MAN["limits"], None, {"max_cut_s": 60}) == []
    assert check("cau-hoi-trong-video", MAN["limits"], None, {"max_cut_s": 6000})
    assert check("cau-hoi-trong-video", MAN["limits"], None, {"ask_tries": True})  # a bool is not a number here
    assert check("cham-bai", {"ask_tries": 2}, None, {"chunk_chars": 8000})


def test_nothing_changed_is_the_shipped_skill_itself():
    assert lay_over("x", "body", MAN, "c", None, {}) == ("body", MAN, "c")


def test_a_stored_number_out_of_bounds_never_reaches_the_model():
    body, man, mark = lay_over("cau-hoi-trong-video", "body", MAN, "c", None, {"max_cut_s": 99999, "ask_tries": 3})
    assert man["limits"] == {"chunk_chars": 10000, "ask_tries": 3} and body == "body" and mark != "c"
    assert MAN["limits"] == {"chunk_chars": 10000, "ask_tries": 2}  # the shipped manifest is not changed in place
