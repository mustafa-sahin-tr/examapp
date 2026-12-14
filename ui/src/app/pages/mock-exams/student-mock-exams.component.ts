import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { MockExamResult, MockExamScore, MockExamService, StudentMockExam, StudentMockExamSession } from '../../services/mock-exam.service';
import { TestService } from '../../services/test.service';
import { entitlementLimitOf } from '../../models/subscription';
import { isPersonalBest, lostNetByTopic, sectionDelta, sparklinePath, totalDelta, wrongCost } from './mock-exam-insights';

/** Issue #693: öğrencinin denemeleri. Her oturum ayrı başlar, süresi sunucuda işler. #901: boş durum denemeyi anlatır. */
@Component({
  selector: 'app-student-mock-exams',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatCardModule, MatIconModule, TranslocoDirective],
  providers: [provideTranslocoScope('mock-exams')],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./mock-exams.scss'],
  template: `
    <div class="me-root me-root--tab" *transloco="let t; prefix: 'mock-exams'">
      <h1 class="me-title">{{ t('student.title') }}</h1>

      @if (failed()) {
        <div class="me-error" role="alert">
          {{ t('student.failed') }}
          <button mat-button (click)="load()">{{ t('retry') }}</button>
        </div>
      } @else if (loaded() && exams().length === 0) {
        <div class="me-empty" data-test="mock-exams-empty">
          <mat-icon aria-hidden="true">timer</mat-icon>
          <h2>{{ t('student.emptyTitle') }}</h2>
          <p>{{ t('student.empty') }}</p>
          <div class="me-empty-actions">
            <a mat-flat-button routerLink="/dashboard">{{ t('student.goDaily') }}</a>
            <a mat-stroked-button routerLink="/score-calculator">{{ t('student.goCalculator') }}</a>
          </div>
        </div>
      }
      @if (startFailed()) {
        <div class="me-error" role="alert">{{ t('student.startFailed') }}</div>
      }

      @for (exam of exams(); track exam.id) {
        <mat-card class="me-card">
          <mat-card-header>
            <mat-card-title>{{ exam.name }}</mat-card-title>
            <mat-card-subtitle>
              {{ exam.templateName }}
              @if (exam.isFreeTrial) {
                <span class="me-free" data-testid="me-free-trial">{{ t('student.freeTrial') }}</span>
              }
            </mat-card-subtitle>
          </mat-card-header>
          <mat-card-content>
            @for (session of exam.sessions; track session.worksheetId) {
              <div class="me-section-head">
                <span>
                  <b>{{ session.name }}</b>
                  <span class="me-note"> · {{ t('student.questions', { count: session.questionCount }) }} · {{ t('minutes', { count: session.durationSeconds / 60 }) }}</span>
                </span>
                @if (session.status === 'Finished') {
                  <span class="me-count me-count-done">{{ t('student.finished') }}</span>
                } @else if (!session.canStart) {
                  <span class="me-note">{{ t('student.notAssigned') }}</span>
                } @else {
                  <button mat-stroked-button class="me-start" (click)="start(session)" [disabled]="starting()">
                    {{ session.status === 'InProgress' ? t('student.resume') : t('student.start') }}
                  </button>
                }
              </div>
            }
          </mat-card-content>
          @if (hasFinished(exam)) {
            <mat-card-actions class="me-actions">
              <a mat-button class="me-result-link" [routerLink]="['/my-mock-exams', exam.id, 'result']">{{ t('student.result') }}</a>
            </mat-card-actions>
          }
        </mat-card>
      }
    </div>
  `,
})
export class StudentMockExamsComponent {
  private readonly service = inject(MockExamService);
  private readonly tests = inject(TestService);
  private readonly router = inject(Router);

  readonly exams = signal<StudentMockExam[]>([]);
  readonly loaded = signal(false);
  readonly failed = signal(false);
  readonly starting = signal(false);
  readonly startFailed = signal(false);

  constructor() {
    this.load();
  }

  load(): void {
    this.failed.set(false);
    this.service.listForStudent().subscribe({
      next: (exams) => {
        this.loaded.set(true);
        this.exams.set(exams ?? []);
      },
      error: () => this.failed.set(true),
    });
  }

  hasFinished(exam: StudentMockExam): boolean {
    return exam.sessions.some((s) => s.status === 'Finished');
  }

  start(session: StudentMockExamSession): void {
    if (session.instanceId !== null) {
      void this.router.navigate(['/testsolve', session.instanceId]);
      return;
    }
    this.starting.set(true);
    this.startFailed.set(false);
    this.tests.startTest(session.worksheetId).subscribe({
      next: (result) => {
        this.starting.set(false);
        void this.router.navigate(['/testsolve', result.instanceId]);
      },
      error: (err: unknown) => {
        this.starting.set(false);
        // Issue #1031: plan sınırında yükseltme penceresi açılır (interceptor); ayrıca hata gösterilmez.
        this.startFailed.set(!entitlementLimitOf(err));
      },
    });
  }
}

/** Ders başına ve toplam doğru, yanlış, boş, net. */
@Component({
  selector: 'app-mock-exam-result',
  standalone: true,
  imports: [DecimalPipe, RouterLink, MatButtonModule, MatCardModule, TranslocoDirective],
  providers: [provideTranslocoScope('mock-exams')],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./mock-exams.scss'],
  template: `
    <div class="me-root" *transloco="let t; prefix: 'mock-exams'">
      @if (failed()) {
        <div class="me-error" role="alert">{{ t('result.failed') }}</div>
      }
      @if (result(); as current) {
        <h1 class="me-title">{{ current.name }}</h1>
        <p class="me-note">{{ current.templateName }}
          @if (current.wrongAnswersPerCorrect > 0) {
            · {{ t('result.rule', { count: current.wrongAnswersPerCorrect }) }}
          }
        </p>
        @if (!current.complete) {
          <p class="me-note me-warning" role="status">{{ t('result.incomplete') }}</p>
        }
        <!-- #1094: denemeyi bitirenler arasında yer (şu ana kadar). -->
        @if (current.ranking; as ranking) {
          <p class="me-rank" data-testid="mock-rank">
            @if (ranking.rank !== null) {
              {{ t('result.rank', { takers: ranking.takers, rank: ranking.rank, top: ranking.topPercent }) }}
            } @else {
              {{ t('result.rankFew', { takers: ranking.takers }) }}
            }
          </p>
          <p class="me-note">{{ t('result.rankAsOf') }}</p>
        }

        <!-- #1446: başkalarıyla değil, öğrencinin kendi önceki denemesiyle kıyas. -->
        @if (delta() !== null) {
          <div class="me-self" [class.me-self--down]="delta()! < 0" data-testid="mock-self-compare">
            @if (spark(); as line) {
              <svg class="me-self__spark" width="120" height="40" viewBox="0 0 120 40" role="img"
                [attr.aria-label]="t('result.self.trendLabel', { count: current.history!.length })">
                <path [attr.d]="line.d" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
                <circle [attr.cx]="line.lastX" [attr.cy]="line.lastY" r="4.5" />
              </svg>
            }
            <div class="me-self__text">
              <strong>{{ t(deltaKey(), { net: (absDelta() | number: '1.0-2') }) }}</strong>
              <span>{{ t('result.self.since', { name: current.previous!.name }) }}@if (best()) { · {{ t('result.self.best', { count: current.history!.length }) }}}</span>
            </div>
          </div>
        }

        <mat-card class="me-card">
          <mat-card-content>
            <table class="me-table">
              <thead>
                <tr>
                  <th scope="col">{{ t('result.subject') }}</th>
                  <th scope="col">{{ t('result.correct') }}</th>
                  <th scope="col">{{ t('result.wrong') }}</th>
                  <th scope="col">{{ t('result.blank') }}</th>
                  <th scope="col">{{ t('result.net') }}</th>
                  @if (current.previous) {
                    <th scope="col">{{ t('result.self.column') }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (section of current.sections; track $index) {
                  <tr>
                    <th scope="row">
                      @if (section.groupName) {
                        <span class="me-note">{{ section.groupName }} · </span>
                      }
                      {{ section.name }}
                    </th>
                    @if (section.pending) {
                      <td colspan="4" class="me-note">{{ t('result.pending') }}</td>
                    } @else {
                      <td>{{ section.correct }}</td>
                      <td>{{ section.wrong }}</td>
                      <td>{{ section.blank }}</td>
                      <td><b>{{ section.net | number: '1.0-2' }}</b></td>
                    }
                    @if (current.previous) {
                      <td>
                        @if (sectionDeltaOf(section); as d) {
                          <span class="me-delta" [class.me-delta--up]="d > 0" [class.me-delta--down]="d < 0">{{ d > 0 ? '↑ +' : '↓ −' }}{{ abs(d) | number: '1.0-2' }}</span>
                        } @else if (sectionDeltaOf(section) === 0) {
                          <span class="me-delta">{{ t('result.self.same') }}</span>
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr class="me-total">
                  <th scope="row">{{ t('result.total') }}</th>
                  <td>{{ current.correct }}</td>
                  <td>{{ current.wrong }}</td>
                  <td>{{ current.blank }}</td>
                  <td><b>{{ current.net | number: '1.0-2' }}</b></td>
                  @if (current.previous) {
                    <td></td>
                  }
                </tr>
              </tfoot>
            </table>
            @if (cost() > 0) {
              <p class="me-note me-cost" data-testid="mock-wrong-cost">
                {{ t('result.self.wrongCost', { wrong: current.wrong, net: (cost() | number: '1.0-2'), count: current.wrongAnswersPerCorrect }) }}
              </p>
            }
          </mat-card-content>
        </mat-card>

        <!-- #1446: netin en çok gittiği konular; her biri o konuda pratiğe gider. -->
        @if (lost().length) {
          <mat-card class="me-card" data-testid="mock-lost-topics">
            <mat-card-content>
              <h2 class="me-subtitle">{{ t('result.lost.title') }}</h2>
              <ul class="me-lost">
                @for (topic of lost(); track topic.topicId) {
                  <li>
                    <a class="me-lost__item" routerLink="/practice"
                      [queryParams]="topic.subjectId ? { subjectId: topic.subjectId, topicId: topic.topicId } : { topicId: topic.topicId }"
                      [attr.aria-label]="t('result.lost.practice', { topic: topic.topicName })">
                      <span class="me-lost__head">
                        <strong>{{ topic.topicName }}</strong>
                        <span class="me-lost__net">−{{ topic.lostNet | number: '1.0-2' }} {{ t('result.net') }}</span>
                      </span>
                      <span class="me-lost__bar" aria-hidden="true"><span [style.width.%]="lostWidth(topic.lostNet)"></span></span>
                      <span class="me-note">{{ topic.sectionName }} · {{ t('result.lost.counts', { wrong: topic.wrong, blank: topic.blank }) }}</span>
                    </a>
                  </li>
                }
              </ul>
              <p class="me-note">{{ t('result.lost.note') }}</p>
            </mat-card-content>
          </mat-card>
        }

        <!-- #1094: madde başına cevabın ve denemeyi bitirenlerin başarısı (doğru şık gösterilmez). -->
        @if (current.questions?.length) {
          <mat-card class="me-card">
            <mat-card-content>
              <details class="me-questions" data-testid="mock-questions">
                <summary>{{ t('result.questions.title', { count: current.questions!.length }) }}</summary>
                <table class="me-table">
                  <thead>
                    <tr>
                      <th scope="col">{{ t('result.subject') }}</th>
                      <th scope="col">{{ t('result.questions.number') }}</th>
                      <th scope="col">{{ t('result.questions.yours') }}</th>
                      <th scope="col">{{ t('result.questions.takers') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (question of current.questions; track $index) {
                      <tr>
                        <th scope="row">{{ question.sectionName }}</th>
                        <td>{{ question.number }}</td>
                        <td [class]="'me-outcome me-outcome--' + question.outcome">{{ t('result.questions.' + question.outcome) }}</td>
                        <td>
                          @if (question.stats?.successPercent != null) {
                            {{ t('result.questions.rate', { percent: question.stats!.successPercent }) }}
                          } @else {
                            <span class="me-note">{{ t('result.questions.few') }}</span>
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
                <p class="me-note">{{ t('result.questions.note') }}</p>
              </details>
            </mat-card-content>
          </mat-card>
        }
      }
      <a mat-button routerLink="/my-mock-exams">{{ t('result.back') }}</a>
    </div>
  `,
})
export class MockExamResultComponent implements OnInit {
  private readonly service = inject(MockExamService);

  private readonly route = inject(ActivatedRoute);

  readonly result = signal<MockExamResult | null>(null);
  readonly failed = signal(false);

  // #1446: kendi geçmişiyle kıyas ve konu bazında kayıp.
  readonly delta = computed(() => {
    const r = this.result();
    return r?.complete ? totalDelta(r) : null;
  });
  readonly absDelta = computed(() => Math.abs(this.delta() ?? 0));
  readonly deltaKey = computed(() => {
    const d = this.delta() ?? 0;
    return d > 0 ? 'result.self.up' : d < 0 ? 'result.self.down' : 'result.self.flat';
  });
  readonly best = computed(() => {
    const r = this.result();
    return !!r && isPersonalBest(r);
  });
  readonly spark = computed(() => sparklinePath((this.result()?.history ?? []).map((h) => h.net)));
  readonly lost = computed(() => {
    const r = this.result();
    return r?.complete ? lostNetByTopic(r) : [];
  });
  readonly cost = computed(() => {
    const r = this.result();
    return r?.complete ? wrongCost(r) : 0;
  });

  sectionDeltaOf(section: MockExamScore): number | null {
    const r = this.result();
    return r ? sectionDelta(r, section) : null;
  }

  abs(n: number): number {
    return Math.abs(n);
  }

  lostWidth(net: number): number {
    const max = this.lost()[0]?.lostNet ?? 0;
    return max > 0 ? (net / max) * 100 : 0;
  }

  ngOnInit(): void {
    this.service.getResult(Number(this.route.snapshot.paramMap.get('id'))).subscribe({ next: (r) => this.result.set(r), error: () => this.failed.set(true) });
  }
}
