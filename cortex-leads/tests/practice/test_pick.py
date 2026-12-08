"""WP69: the rules that choose a practice round (practice/pick.py), each on its own."""
from datetime import date, timedelta

from cortex_leads.practice import pick as p

TODAY = date(2026, 12, 7)


def ago(n: int) -> date:
    return TODAY - timedelta(days=n)


def items(prefix: str, n: int, kind: str = "single") -> list[p.Item]:
    return [p.Item(("set", f"{prefix}{i:02d}"), kind) for i in range(n)]


def events(wrong: int, right: int, age: float = 0) -> list[p.Event]:
    return [p.Event(age, False)] * wrong + [p.Event(age, True)] * right


def test_the_error_rate_is_smoothed_and_old_answers_fade():
    assert p.error_rate([]) == 0.5  # nothing known: neither good nor bad
    assert p.error_rate(events(1, 0)) == 2 / 3  # one wrong answer is not 100%
    assert round(p.error_rate(events(6, 4)), 2) == 0.58
    fresh, old = p.error_rate(events(5, 5) + events(0, 5, age=0)), p.error_rate(events(5, 5, age=28) + events(0, 5, age=0))
    assert old < fresh  # the same mistakes four weeks ago weigh a quarter
    assert p.error_rate([p.Event(0, False, p.PRACTICE_WEIGHT)]) < p.error_rate([p.Event(0, False)])


def test_a_question_comes_back_1_3_7_days_on_by_its_streak_and_is_learnt_after_three():
    wrong = p.Item(("set", "a"), "single", [p.Seen(ago(1), False)])
    assert p.rank(wrong, TODAY)[0] == 0 and p.rank(p.Item(("set", "a"), "single", [p.Seen(ago(0), False)]), TODAY) is None
    once = [p.Seen(ago(9), False), p.Seen(ago(2), True)]
    assert p.rank(p.Item(("set", "b"), "single", once), TODAY) is None  # right 2 days ago: not before day 3
    assert p.rank(p.Item(("set", "b"), "single", [p.Seen(ago(3), True)]), TODAY)[0] == 2
    assert p.rank(p.Item(("set", "c"), "single", [p.Seen(ago(6), True), p.Seen(ago(3), True)]), TODAY) is None  # 7 days after the second
    learnt = [p.Seen(ago(20), True), p.Seen(ago(17), True), p.Seen(ago(13), True)]
    assert p.rank(p.Item(("set", "d"), "single", learnt), TODAY) is None
    assert p.rank(p.Item(("set", "d"), "single", [*learnt[:2], p.Seen(ago(14), True)]), TODAY)[0] == 3  # a filler, 14 days on
    assert p.rank(p.Item(("set", "e"), "single"), TODAY) == (1, 0)


def test_the_share_has_a_floor_and_a_cap():
    got = p.share([0.58, 0.33, 0.17, 0.17], 10)
    assert sum(got) == 10 and min(got) >= 1 and got[0] == max(got)
    assert p.share([0.9, 0.1], 10) == [6, 4]  # 60% at most from one day
    assert p.share([1.0], 10) == [10]  # one day alone has no cap to keep
    assert p.share([0.5] * 12, 10).count(0) == 2  # fewer questions than days: no floor, but still all ten


def test_the_day_with_more_mistakes_gets_more_of_the_round():
    days = [p.Day("d1", events(6, 4), items("a", 20)), p.Day("d2", events(3, 7), items("b", 20)), p.Day("d3", events(1, 9), items("c", 20)),
            p.Day("d4", events(1, 9), items("d", 20))]
    picks, rates = p.choose(days, TODAY)
    per = {sid: sum(x.session_id == sid for x in picks) for sid in ("d1", "d2", "d3", "d4")}
    assert len(picks) == p.BUDGET_S // p.CODE_COST_S
    assert per == {"d1": 4, "d2": 2, "d3": 2, "d4": 2}  # 0.58/0.33/0.17/0.17 after a floor of one each
    assert rates["d1"] > rates["d4"]
    assert [x.session_id for x in picks[:4]] == ["d1", "d2", "d3", "d4"]  # days in turn, the neediest first


def test_wrong_questions_come_first_then_new_ones_and_nothing_not_yet_due():
    seen_ok = p.Item(("set", "ok"), "single", [p.Seen(ago(1), True)])
    wrong = p.Item(("set", "wrong"), "single", [p.Seen(ago(2), False)])
    new = p.Item(("set", "new"), "single")
    picks, _ = p.choose([p.Day("d1", events(1, 1), [seen_ok, new, wrong])], TODAY)
    assert [x.key[1] for x in picks] == ["wrong", "new"]


def test_a_day_short_of_questions_hands_its_share_on():
    picks, _ = p.choose([p.Day("d1", events(9, 1), items("a", 2)), p.Day("d2", events(1, 9), items("b", 20))], TODAY)
    assert sum(x.session_id == "d1" for x in picks) == 2 and len(picks) == 10


def test_the_round_keeps_to_its_time_and_to_two_graded_answers():
    mixed = items("o", 4, "open") + items("s", 4, "speak") + items("q", 20)
    picks, _ = p.choose([p.Day("d1", events(5, 5), mixed)], TODAY)
    assert sum(x.kind in ("open", "speak") for x in picks) <= p.MAX_GRADED
    assert sum(p.COST_S.get(x.kind, p.CODE_COST_S) for x in picks) <= p.BUDGET_S
    one, _ = p.choose([p.Day("d1", events(1, 1), items("o", 3, "open"))], TODAY, budget_s=60)
    assert len(one) == 1  # a round always has something, even when one answer is longer than the time


def test_nothing_due_means_no_round():
    done = [p.Item(("set", "x"), "single", [p.Seen(TODAY, True)])]
    assert p.choose([p.Day("d1", events(5, 0), done)], TODAY)[0] == []
    assert p.choose([], TODAY)[0] == []


def test_a_question_tied_to_two_days_is_asked_once_and_the_shared_ones_are_split():
    shared = items("q", 6)
    picks, _ = p.choose([p.Day("d1", [], shared), p.Day("d2", [], shared)], ago(0))
    keys = [x.key for x in picks]
    assert len(keys) == len(set(keys)) == 6
    assert {x.session_id for x in picks} == {"d1", "d2"}
    picks, _ = p.choose([p.Day("d1", [], shared[:1]), p.Day("d2", [], shared[:1])], ago(0))
    assert len(picks) == 1
