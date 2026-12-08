"""Mô phỏng ôn tập theo buổi: thời gian, số câu cần soạn mỗi buổi, chất lượng nhớ.
Mô hình nhớ giả định (không phải dữ liệu thật): P(đúng) = K * exp(-Δ/S).
  K: mức hiểu của buổi (0..1), S: độ bền trí nhớ (ngày).
  Làm đúng: S tăng nhiều hơn khi đang sắp quên (spacing / desirable difficulty).
  Làm sai: có lời giải nên K tăng, S giảm nhẹ.
"""
import math, random, statistics as st

SESSIONS, GAP = 12, 3.5          # 12 buổi, 2 buổi/tuần
END = SESSIONS * GAP + 14        # kiểm tra 2 tuần sau buổi cuối
VIDEO_Q = 8                      # câu hỏi trong video mỗi buổi
SEC = 40                         # ~30 s làm + 10 s đọc lời giải

def student(rng):
    return [dict(K=min(.95, max(.25, rng.gauss(.65, .15))), S=rng.uniform(6, 12), last=None, ok=1, n=2, ages=[], redo=0) for _ in range(SESSIONS)]

def p_correct(s, t):
    return s["K"] * math.exp(-(t - s["last"]) / s["S"])

def answer(s, t, rng, w=1.0):
    p = p_correct(s, t); c = rng.random() < p
    R = math.exp(-(t - s["last"]) / s["S"])
    if c: s["S"] *= 1 + 1.6 * (1 - R) + .15; s["K"] += .02 * (1 - s["K"])
    else: s["K"] += .10 * (1 - s["K"]); s["S"] = max(1.0, s["S"] * .8)
    s["last"] = t; s["ages"].append((t, c, w))
    return c

def err_rate(s, t):  # (sai+1)/(làm+2), câu cũ nhẹ dần (nửa đời 14 ngày)
    wr = wn = 0
    for (ta, c, w) in s["ages"]:
        d = .5 ** ((t - ta) / 14) * w; wn += d; wr += d * (not c)
    return (wr + 1) / (wn + 2)

def allocate(ws, N, floor, cap):
    k = len(ws)
    if N < k * floor: floor = 0
    base = [floor] * k; left = N - floor * k
    tot = sum(ws) or 1; raw = [left * w / tot for w in ws]
    alloc = [b + int(r) for b, r in zip(base, raw)]
    rem = sorted(range(k), key=lambda i: raw[i] - int(raw[i]), reverse=True)
    for i in rem[: N - sum(alloc)]: alloc[i] += 1
    capn = max(1, int(cap * N))
    over = sum(max(0, a - capn) for a in alloc); alloc = [min(a, capn) for a in alloc]
    while over > 0:  # trả phần vượt trần cho buổi khác theo trọng số
        for i in sorted(range(k), key=lambda i: -ws[i]):
            if over and alloc[i] < capn: alloc[i] += 1; over -= 1
        if all(a >= capn for a in alloc): break
    return alloc

def run(N=10, policy="weighted", every=1, adherence=1.0, threshold=0.0, floor=1, cap=.6, n=300, seed=1):
    rng = random.Random(seed); out = dict(rec=[], weak=[], mins=[], acc=[], demand=[])
    for _ in range(n):
        ss = student(rng); asked = 0; ok = 0; demand = [0] * SESSIONS
        day = 0.0
        while day < END - 14 + 1e-9:
            for i in range(SESSIONS):  # buổi học: xem video, trả lời câu trong video
                if abs(day - i * GAP) < 1e-9:
                    ss[i]["last"] = day
                    for _ in range(VIDEO_Q):
                        if not answer(ss[i], day, rng): ss[i]["redo"] += 1
            learned = [i for i in range(SESSIONS) if ss[i]["last"] is not None]
            if learned and policy != "none" and (round(day) % every == 0) and rng.random() < adherence and day == int(day):
                ws = [err_rate(ss[i], day) for i in learned]
                if max(ws) >= threshold:
                    if policy == "weighted": alloc = allocate(ws, N, floor, cap)
                    elif policy == "uniform": alloc = allocate([1] * len(ws), N, 0, 1)
                    elif policy == "worst": alloc = [N if w == max(ws) else 0 for w in ws]
                    for i, a in zip(learned, alloc):
                        for _ in range(a):
                            if ss[i]["redo"] > 0: ss[i]["redo"] -= 1
                            else: demand[i] += 1
                            c = answer(ss[i], day, rng, w=.5); asked += 1; ok += c
                            if not c: ss[i]["redo"] += 1
            day = round(day + 0.5, 1)
        rec = [p_correct(s, END) for s in ss]
        out["rec"].append(st.mean(rec)); out["weak"].append(min(rec))
        out["mins"].append(asked * SEC / 60); out["acc"].append(ok / asked if asked else float("nan"))
        out["demand"] += demand
    d = sorted(out["demand"])
    return dict(rec=st.mean(out["rec"]), weak=st.mean(out["weak"]), total_min=st.mean(out["mins"]),
                per_day=st.mean(out["mins"]) / ((END - 14) / every * adherence) if policy != "none" else 0,
                acc=st.mean([a for a in out["acc"] if a == a]) if policy != "none" else float("nan"),
                pool_p50=d[len(d) // 2], pool_p90=d[int(len(d) * .9)])

def row(label, r):
    print(f"{label:<34} {r['rec']*100:5.1f}% {r['weak']*100:6.1f}% {r['per_day']:6.1f}' {r['total_min']:6.0f}' {r['acc']*100:6.1f}% {r['pool_p50']:5d} {r['pool_p90']:5d}")

hdr = f"{'Thiết lập':<34} {'Nhớ TB':>6} {'B.yếu':>7} {'p/ngày':>7} {'Tổng':>7} {'Đúng':>7} {'p50':>5} {'p90':>5}"
print("A. Số câu mỗi lượt (ôn hằng ngày, chia theo mức sai, sàn 1, trần 60%)"); print(hdr)
row("Không ôn", run(policy="none"))
for N in (3, 5, 10, 15, 20, 30): row(f"N={N}", run(N=N))
print("\nB. Cách chia câu (N=10, hằng ngày)"); print(hdr)
row("Chia theo mức sai (sàn 1, trần 60%)", run(N=10))
row("Chia đều mọi buổi", run(N=10, policy="uniform"))
row("Chỉ buổi sai nhiều nhất", run(N=10, policy="worst"))
row("Theo mức sai, không sàn, không trần", run(N=10, floor=0, cap=1))
print("\nC. Tần suất và mức học sinh chịu làm (N=10, chia theo mức sai)"); print(hdr)
row("Hằng ngày, làm 100%", run(N=10))
row("Hằng ngày, làm 50% số ngày", run(N=10, adherence=.5))
row("2 ngày/lần, làm 100%", run(N=10, every=2))
row("2 ngày/lần, N=20", run(N=20, every=2))
row("Hằng ngày, chỉ khi mức sai ≥0,3", run(N=10, threshold=.3))
