import { Check, ChevronLeft, RotateCcw } from 'lucide-react'
import clsx from 'clsx'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Badge, Button, Card, Empty, ErrorBox, Loading, Page, backCls } from '../components/ui'
import { Ask } from './QuizPlayer'
import { useClassPractice, useMyPractice, usePracticeAnswer, usePracticeSpeak, type PracticeItem, type PracticeRound, type QuizItem } from './api'

/* Ôn tập (WP69, docs/PHIEU-ontap.md). One round a day per class, about 7 minutes, picked by the server: more from the days the student gets
   wrong, the wrong ones asked again after 1, 3 and 7 days. No set hour: the round waits for the student until the day ends, and a missed day
   does not pile up — tomorrow there is simply a new round. */

const WIDE = 'mx-auto max-w-[1280px]'
const asQuiz = (x: PracticeItem): QuizItem => ({ ...x, id: String(x.n), at: 0, cut_to: null })
const left = (r: PracticeRound) => r.total - r.done

/** On a class page: today's round of that class, if there is one. */
export function PracticeBanner({ classId }: { classId: string }) {
  const r = useMyPractice().data?.classes.find((c) => c.id === classId)?.round
  if (!r) return null
  const over = left(r) === 0
  return (
    <div className={clsx('flex flex-wrap items-center gap-3 rounded-field px-4 py-2 sm:py-3', over ? 'bg-ok-soft' : 'bg-accent-soft')}>
      {over ? <Check className="size-5 shrink-0 text-ok" aria-hidden /> : <RotateCcw className="size-5 shrink-0 text-accent" aria-hidden />}
      <p className="min-w-0 flex-1 text-subhead">{over ? <b className="font-semibold">Em đã ôn xong hôm nay.</b>
        : <><b className="font-semibold">Ôn tập hôm nay: {left(r)} câu, khoảng {r.minutes} phút.</b> <span className="text-ink-2 max-sm:hidden">Lúc nào rảnh trong ngày cũng được.</span></>}</p>
      {!over && <Link to={`/student/practice/${classId}`} className="press inline-flex h-9 items-center rounded-field bg-accent px-3.5 text-subhead font-semibold text-white">{r.done ? 'Ôn tiếp' : 'Bắt đầu ôn'}</Link>}
    </div>)
}

/** /student/practice: today's round of every class. */
export function PracticeList() {
  const { data, isPending, isError, refetch } = useMyPractice()
  return (
    <Page title="Ôn tập" subtitle="Mỗi ngày một lượt ngắn cho từng lớp, ôn lại những phần em hay sai" className={WIDE}>
      {isPending ? <Loading /> : isError ? <ErrorBox onRetry={() => refetch()} /> : data.classes.length === 0 ? <Empty>Em chưa được xếp vào lớp nào.</Empty> : (
        <ul aria-label="Ôn tập theo lớp" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.classes.map((c) => (
          <li key={c.id}><Card className="flex h-full flex-col gap-2 p-4">
            <h2 className="text-headline">{c.name}</h2>
            {!c.round ? <p className="text-subhead text-ink-2">Hôm nay chưa có câu nào cần ôn.</p> : left(c.round) === 0
              ? <p className="flex items-center gap-1.5 text-subhead font-semibold text-ok"><Check className="size-4" aria-hidden />Đã ôn xong hôm nay</p>
              : <>
                <p className="text-subhead">{left(c.round)} câu · khoảng {c.round.minutes} phút</p>
                <Link to={`/student/practice/${c.id}`} className="press mt-auto inline-flex h-9 w-fit items-center rounded-field bg-accent px-3.5 text-subhead font-semibold text-white">{c.round.done ? 'Ôn tiếp' : 'Bắt đầu ôn'}</Link>
              </>}
          </Card></li>))}</ul>)}
    </Page>)
}

function Round({ classId, roundId, items }: { classId: string; roundId: string; items: PracticeItem[] }) {
  const firstOpen = items.findIndex((x) => !x.state?.done)
  const [at, setAt] = useState(firstOpen < 0 ? items.length : firstOpen)
  const answer = usePracticeAnswer(classId, roundId)
  const speak = usePracticeSpeak(classId, roundId)
  const next = () => { answer.reset(); speak.reset(); const k = items.findIndex((x, i) => i > at && !x.state?.done); setAt(k < 0 ? items.length : k) }
  const done = items.filter((x) => x.state?.done).length
  const right = items.filter((x) => x.state?.done && x.state.correct === true && x.state.tries === 1).length
  const progress = <div role="progressbar" aria-label="Tiến độ lượt ôn" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} className="h-1.5 overflow-hidden rounded-full bg-fill">
    <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(100 * done) / items.length}%` }} /></div>
  if (at >= items.length) {
    const open = items.findIndex((x) => !x.state?.done)  // one still being graded, or skipped past
    return (
      <div className="flex flex-col gap-4">{progress}
        <Card className="flex flex-col items-start gap-2 p-5">
          <h2 className="flex items-center gap-2 text-title3"><Check className="size-5 text-ok" aria-hidden />{open < 0 ? 'Em đã xong lượt ôn hôm nay' : 'Em đã đi hết lượt ôn'}</h2>
          <p className="text-body">Đúng ngay lần đầu {right}/{items.length} câu. Câu nào sai sẽ được hỏi lại vào những ngày tới.</p>
          {open >= 0 && <Button onClick={() => setAt(open)}>Xem câu chưa xong</Button>}
        </Card>
      </div>)
  }
  const item = items[at]
  return (
    <div className="flex flex-col gap-3">
      {progress}
      <p className="text-footnote text-ink-2">Ôn lại: <b className="font-semibold text-ink">{item.day.title}</b></p>
      <Ask key={item.n} q={asQuiz(item)} n={at + 1} total={items.length} busy={answer.isPending || speak.isPending} error={answer.error ?? speak.error}
        onAnswer={(a) => answer.mutate({ n: item.n, answer: a })} onSpeak={(audio) => speak.mutate({ n: item.n, audio })} onNext={next} onLater={next} />
    </div>)
}

/** /student/practice/:classId — today's round of one class, one question at a time. */
export function PracticePage() {
  const { classId = '' } = useParams()
  const { data, isPending, isError, refetch } = useClassPractice(classId)
  const back = <Link to={`/student/classes/${classId}`} aria-label="Về lớp học" className={backCls}><ChevronLeft strokeWidth={2} aria-hidden /></Link>
  if (isPending) return <Loading />
  if (isError) return <Page title="Ôn tập" back={back} className={WIDE}><ErrorBox onRetry={() => refetch()}>Không mở được lượt ôn của lớp này.</ErrorBox></Page>
  return (
    <Page title="Ôn tập hôm nay" subtitle={data.round ? `${data.class.name} · khoảng ${data.round.minutes} phút` : data.class.name} back={back} className="mx-auto w-full max-w-2xl">
      {!data.round || data.items.length === 0 ? <Empty icon={RotateCcw}>Hôm nay em chưa có câu nào cần ôn. Ngày mai quay lại nhé.</Empty>
        : <Round classId={classId} roundId={data.round.id} items={data.items} />}
      {data.days.length > 0 && (
        <section aria-label="Buổi em nên xem lại" className="flex flex-col gap-2">
          <h2 className="text-subhead font-semibold">Buổi em hay sai nhất</h2>
          <ul className="flex flex-wrap gap-1.5">{data.days.map((d) => <li key={d.id}><Badge tone="warn">{d.title}</Badge></li>)}</ul>
        </section>)}
    </Page>)
}
