import { DailySet } from '../../models/practice';
import { FlashcardDueSummary } from '../../models/flashcard.model';
import { UserProgram } from '../../models/program.interfaces';
import { StudyPlan, studyPlanTaskLink } from '../../models/study-plan.model';
import { StudentAssignmentHomework, StudentHomework } from '../../services/homework.service';

/** Issue #1450: Bugün listesindeki bir iş. */
export type TodayKind = 'assignment' | 'homework' | 'program' | 'studyPage' | 'daily' | 'plan' | 'flashcards';

export interface TodayItem {
  key: string;
  kind: TodayKind;
  /** Gösterilecek ad; boşsa {@link titleKey} çevrilir. */
  title: string;
  titleKey?: string;
  /** Çeviri anahtarı (`today.detail.*`) ve parametreleri. */
  detailKey: string;
  detailParams: Record<string, string | number>;
  done: boolean;
  /** Süresi geçmiş ya da bugün / yarın bitiyor. */
  urgent: boolean;
  /** Tahmini dakika; bilinmiyorsa null. */
  minutes: number | null;
  route: string;
  queryParams?: Record<string, number>;
}

export interface TodaySources {
  assignments: StudentAssignmentHomework[] | null;
  homework: StudentHomework[] | null;
  programs: UserProgram[] | null;
  plan: StudyPlan | null;
  daily: DailySet | null;
  flashcards: FlashcardDueSummary | null;
}

/** Haftalık görevlerden Bugün'e en çok bu kadarı gelir (gerisi haftalık görevler sayfasında). */
export const PLAN_TASKS_PER_DAY = 2;

const KIND_ORDER: TodayKind[] = ['assignment', 'homework', 'program', 'studyPage', 'daily', 'plan', 'flashcards'];
const DAY_MS = 86_400_000;

/** Yerel takvim günü, `yyyy-MM-dd`. */
export function localDay(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

/** Tarih (ISO ya da `yyyy-MM-dd`) bugünden kaç gün sonra (yerel gün; geçmiş negatif). */
export function daysFrom(value: string, now: Date): number {
  const day = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  const a = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((a - b) / DAY_MS);
}

/**
 * Issue #1450: bugünün işleri. Ödevler süresi geçmişse ya da bugün / yarın bitiyorsa; programın bugünkü dersleri ve tarih aralığı bugünü
 * kapsayan çalışma sayfaları; haftalık planın yapılmamış ilk {@link PLAN_TASKS_PER_DAY} görevi; günün soruları; tekrar zamanı gelen bilgi
 * kartları. Bugün biten işler "yapıldı" olarak kalır. Sıra: yapılmamışlar önce, acil olanlar önce, sonra tür.
 */
export function buildTodayItems(sources: TodaySources, now: Date): TodayItem[] {
  const items: TodayItem[] = [];
  const today = localDay(now);

  for (const a of sources.assignments ?? []) {
    const due = daysFrom(a.dueAt, now);
    const doneToday = a.status === 'Completed' && !!a.completedAt && daysFrom(a.completedAt, now) === 0;
    if (a.status === 'Completed' ? !doneToday : due > 1 && a.status !== 'Overdue') continue;
    items.push({
      key: `a${a.assignmentId}`,
      kind: 'assignment',
      title: a.worksheetName,
      detailKey: a.status === 'Overdue' ? 'detail.overdue' : due <= 0 ? 'detail.dueToday' : 'detail.dueTomorrow',
      detailParams: { teacher: a.teacherName },
      done: a.status === 'Completed',
      urgent: a.status !== 'Completed',
      minutes: null,
      route: `/test/${a.worksheetId}`,
    });
  }

  for (const h of sources.homework ?? []) {
    const due = daysFrom(h.dueDate, now);
    const doneToday = !!h.studentDoneAt && daysFrom(h.studentDoneAt, now) === 0;
    if (h.studentDoneAt ? !doneToday : due > 1 && !h.isOverdue) continue;
    items.push({
      key: `h${h.id}`,
      kind: 'homework',
      title: [h.subjectName, h.bookName].filter(Boolean).join(' · '),
      detailKey: h.isOverdue ? 'detail.overdue' : due <= 0 ? 'detail.dueToday' : 'detail.dueTomorrow',
      detailParams: { teacher: h.teacherName },
      done: !!h.studentDoneAt,
      urgent: !h.studentDoneAt,
      minutes: null,
      route: '/my-homework',
    });
  }

  for (const p of (sources.programs ?? []).filter((x) => x.isActive)) {
    for (const s of p.schedules.filter((x) => x.scheduleDate.slice(0, 10) === today)) {
      items.push({
        key: `p${s.id}`,
        kind: 'program',
        title: s.subjectName,
        detailKey: s.questionCount ? 'detail.programQuestions' : 'detail.program',
        detailParams: { program: p.programName ?? '', count: s.questionCount ?? 0 },
        done: s.isCompleted,
        urgent: false,
        minutes: s.studyDurationMinutes ?? null,
        route: `/programs/${p.id}/detail`,
      });
    }
    for (const s of p.studyItemSchedules.filter((x) => x.startDate.slice(0, 10) <= today && x.endDate.slice(0, 10) >= today)) {
      if (s.isCompleted && !(s.completedDate && daysFrom(s.completedDate, now) === 0)) continue;
      items.push({
        key: `s${s.id}`,
        kind: 'studyPage',
        title: s.studyItemTitle,
        detailKey: 'detail.studyPage',
        detailParams: { program: p.programName ?? '' },
        done: s.isCompleted,
        urgent: false,
        minutes: null,
        route: `/programs/${p.id}/detail`,
      });
    }
  }

  const daily = sources.daily;
  if (daily && daily.status !== 'Empty' && daily.total > 0) {
    items.push({
      key: 'daily',
      kind: 'daily',
      title: '',
      titleKey: 'name.daily',
      detailKey: daily.status === 'Completed' ? 'detail.dailyDone' : 'detail.daily',
      detailParams: { total: daily.total, correct: daily.correct, answered: daily.answered },
      done: daily.status === 'Completed',
      urgent: false,
      minutes: Math.max(1, Math.round(daily.total * 1.5)),
      route: '/practice',
      queryParams: { daily: 1 },
    });
  }

  for (const t of (sources.plan?.tasks ?? []).filter((x) => !x.done).slice(0, PLAN_TASKS_PER_DAY)) {
    const link = studyPlanTaskLink(t);
    items.push({
      key: `t${t.id}`,
      kind: 'plan',
      title: t.title ?? '',
      titleKey: `planKind.${t.kind}`,
      detailKey: t.subjectName ? 'detail.planSubject' : 'detail.plan',
      detailParams: { subject: t.subjectName ?? '' },
      done: false,
      urgent: false,
      minutes: null,
      route: link.route,
      queryParams: link.queryParams,
    });
  }

  const cards = sources.flashcards?.count ?? 0;
  if (cards > 0) {
    items.push({
      key: 'flashcards',
      kind: 'flashcards',
      title: '',
      titleKey: 'name.flashcards',
      detailKey: 'detail.flashcards',
      detailParams: { count: cards },
      done: false,
      urgent: false,
      minutes: Math.max(1, Math.ceil(cards / 4)),
      route: '/flashcards/review',
    });
  }

  return items.sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      Number(b.urgent) - Number(a.urgent) ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  );
}

/** Yapılmamış işlerin bilinen tahmini dakikaları toplamı. */
export function remainingMinutes(items: TodayItem[]): number {
  return items.filter((i) => !i.done).reduce((sum, i) => sum + (i.minutes ?? 0), 0);
}
