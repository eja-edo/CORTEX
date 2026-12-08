"""`serve`: lõi (:8200) + Messenger giả (:8300) + vòng đồng hồ + vòng bài giảng và chấm bài, một process asyncio. Ctrl+C để dừng."""
import asyncio
import contextlib
import logging
import signal
import socket
from datetime import UTC, datetime
from typing import Any

import uvicorn
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from cortex_leads.core.logs import setup_logging
from dev.local import env
from dev.local.channel import create_channel_app
from dev.local.fakellm import LocalFakeProvider

TICK_EVERY_S = 5  # WP16: lượt khách cần phản hồi trong ~30 giây
log = logging.getLogger("dev.local")


def make_gateway():
    from cortex_leads.llm.gateway import LLMGateway
    from cortex_leads.llm.providers import OpenAICompatibleProvider

    cfg = env.read_env_file(env.LLM_ENV)
    keys = ("CL_LLM_BASE_URL", "CL_LLM_API_KEY", "CL_LLM_MODEL_LITE")
    if all(cfg.get(k) for k in keys):
        log.info("LLM: THẬT (%s @ %s) từ data/llm.env", cfg["CL_LLM_MODEL_LITE"], cfg["CL_LLM_BASE_URL"])
        import os

        from cortex_leads.config import get_settings
        for k in ("CL_LLM_MODEL_LITE", "CL_LLM_MODELS"):  # what Cài đặt AI offers: the default and the other models listed in data/llm.env
            if cfg.get(k):
                os.environ[k] = cfg[k]
        get_settings.cache_clear()
        if cfg.get("CL_LLM_MODELS"):
            log.info("LLM: chủ được chọn thêm theo kỹ năng: %s", cfg["CL_LLM_MODELS"])
        log.warning("Chỉ gõ dữ liệu tự bịa. Không dán dữ liệu khách thật nếu endpoint này không có DPA (REVIEW R2). "
                    "SĐT/email/tên được che trước khi gọi, nhưng đó chỉ là lớp giảm thiểu.")
        return LLMGateway(OpenAICompatibleProvider(
            base_url=cfg["CL_LLM_BASE_URL"], api_key=cfg["CL_LLM_API_KEY"],
            default_model=cfg["CL_LLM_MODEL_LITE"]))
    log.info("LLM: giả (chưa có data/llm.env) - nháp soạn sẵn từ catalog, không gọi mạng")
    return LLMGateway(LocalFakeProvider(), retry_delay_s=0)


def _port_free(port: int) -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


class Clock:
    """sweep_once -> run_pending -> deliver_once -> cron_once -> notify_once (như `cli worker`), mỗi lần một người chạy (khoá)."""

    def __init__(self, gateway: Any) -> None:
        self.gateway, self.lock = gateway, asyncio.Lock()
        self.engine = create_async_engine(__import__("os").environ["CL_DATABASE_OWNER_URL"])

    async def counts(self) -> tuple[int, int]:
        async with self.engine.connect() as c:
            drafts = (await c.execute(text("select count(*) from draft"))).scalar_one()
            errs = (await c.execute(text(
                "select count(*) from trigger_run where status = 'error'"))).scalar_one()
        return drafts, errs

    async def __call__(self) -> dict[str, Any]:
        from cortex_leads.clock.sweeper import sweep_once
        from cortex_leads.cron.runner import cron_once
        from cortex_leads.notify.worker import notify_once
        from cortex_leads.outbound.worker import deliver_once
        from cortex_leads.runner.customer_run import run_pending

        async with self.lock:
            d0, e0 = await self.counts()
            fired = await sweep_once(datetime.now(UTC))
            runs = await run_pending(datetime.now(UTC), self.gateway)
            sent = await deliver_once(datetime.now(UTC))
            made = await cron_once(datetime.now(UTC), self.gateway)  # danh sách sáng nay, báo cáo tuần/tháng
            await notify_once(datetime.now(UTC))  # đẩy Telegram nếu có token; không có thì bỏ qua
            d1, e1 = await self.counts()
        res = {"hoi_thoai_den_gio": fired, "job_da_chay": runs, "nhap_moi": d1 - d0,
               "tin_xu_ly_gui": sent, "cron_moi": made, "job_loi": e1 - e0}
        if any(res.values()):
            log.info("đồng hồ: %d hội thoại tới giờ, %d job chạy, %d nháp mới, %d tin gửi, %d kết quả cron%s", fired, runs, d1 - d0, sent, made,
                     f", {e1 - e0} job LỖI (xem log)" if e1 - e0 else "")
        return res


async def _loop(clock: Clock, stop: asyncio.Event) -> None:
    while not stop.is_set():
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), TICK_EVERY_S)
        if stop.is_set():
            return
        try:
            await clock()
        except Exception:
            log.exception("đồng hồ: lượt chạy lỗi")


LESSONS_EVERY_S = 15  # WP59: a recording dropped straight into a class's Drive folder is found within this; one uploaded in the page is listed at once
GRADER_EVERY_S = 30


async def _work_loop(name: str, every: float, once, stop: asyncio.Event) -> None:
    """A slow loop of its own (lesson recaps, Classroom grading), apart from the clock: a transcription takes minutes and must not hold up
    the chat. As in production, where `cli lessons` and `cli classroom` run beside `cli worker`."""
    while not stop.is_set():
        try:
            await once()
        except Exception:
            log.exception("%s: lượt chạy lỗi", name)
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), every)


def _slow_loops(gateway, stop: asyncio.Event) -> list:
    from cortex_leads.config import get_settings
    from cortex_leads.connectors.speech import make_transcriber
    from cortex_leads.grader.job import grader_once
    from cortex_leads.lessons.files_job import files_once
    from cortex_leads.lessons.job import lessons_once, new_client
    from cortex_leads.lessons.media_job import media_once
    from cortex_leads.lessons.post import post_once

    client = new_client()
    transcriber = make_transcriber(get_settings(), client)  # one for every pass: the local model is loaded once

    async def lessons() -> None:
        await files_once(datetime.now(UTC))
        made = await lessons_once(datetime.now(UTC), gateway, transcriber=transcriber, client=client)
        await post_once(datetime.now(UTC))
        if made:
            log.info("bài giảng: %d tổng kết mới", made)

    async def media() -> None:  # WP66: player versions, apart so an encode never holds up the words
        made = await media_once(datetime.now(UTC))
        if made:
            log.info("video: %d bản phát mới", made)

    async def grading() -> None:
        made = await grader_once(datetime.now(UTC), gateway)
        if made:
            log.info("chấm bài: %d đề xuất mới", made)
    return [asyncio.create_task(_work_loop("bài giảng", LESSONS_EVERY_S, lessons, stop)),
            asyncio.create_task(_work_loop("video", LESSONS_EVERY_S, media, stop)), asyncio.create_task(_work_loop("chấm bài", GRADER_EVERY_S, grading, stop))]


def _server(app: Any, port: int) -> uvicorn.Server:
    s = uvicorn.Server(uvicorn.Config(app, host=env.HOST, port=port, log_level="warning"))
    s.capture_signals = contextlib.nullcontext  # type: ignore[method-assign]  # ta tự bắt Ctrl+C
    return s


async def run() -> None:
    setup_logging()
    local = env.load_local()
    for port in (env.CORE_PORT, env.CHANNEL_PORT):
        if not _port_free(port):
            raise SystemExit(f"Cổng {port} đang bận. Tắt process đang giữ cổng rồi chạy lại.")
    from cortex_leads.app import create_app
    from cortex_leads.connectors.object_store import S3Store, StoreError, get_store

    try:  # the developer's MinIO (docker compose): make the bucket on the first run
        store = get_store()
        if isinstance(store, S3Store):
            await store.ensure_bucket()
    except StoreError as e:
        log.warning("Chưa có nơi lưu tệp (CL_STORAGE_*: %s): tải bản ghi và tài liệu lên sẽ bị từ chối.", e.code)

    clock = Clock(make_gateway())
    core, chan = _server(create_app(), env.CORE_PORT), _server(create_channel_app(local, clock), env.CHANNEL_PORT)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop.set)
    tasks = [asyncio.create_task(core.serve()), asyncio.create_task(chan.serve()),
             asyncio.create_task(_loop(clock, stop)), *_slow_loops(clock.gateway, stop)]
    for _ in range(100):
        if core.started and chan.started:
            break
        await asyncio.sleep(0.1)
    else:
        stop.set()
    if stop.is_set():
        log.error("Server không lên được.")
    else:
        log.info("Đang chạy. Trang khách giả: %s/   Trang nhân viên: %s/staff/login", env.CHANNEL_URL, env.CORE_URL)
        # never the key itself: this line ends up in journald / log files that more people can read than data/local.env
        log.info("Staff API key: %s… (đầy đủ trong %s). Đồng hồ tự chạy mỗi %ss. Ctrl+C để dừng.", local["LOCAL_STAFF_KEY"][:8], env.LOCAL_ENV, TICK_EVERY_S)
        log.info("Bài giảng: tìm và xử lý bản ghi mỗi %ss. Chấm bài Classroom: mỗi %ss.", LESSONS_EVERY_S, GRADER_EVERY_S)
    await stop.wait()
    log.info("Đang dừng...")
    core.should_exit = chan.should_exit = True
    await asyncio.wait(tasks, timeout=10)
    for t in tasks:
        t.cancel()
    await clock.engine.dispose()
    from cortex_leads.db.session import get_engine

    await get_engine().dispose()
    log.info("Đã dừng.")
