import type { MockedObject } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { createComponent, EnvironmentInjector, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';

import { ExamTemplatesComponent } from './exam-templates.component';
import { MockExamBuilderComponent, SectionQuestionsDialogComponent } from './mock-exam-builder.component';
import { MockExamsComponent } from './mock-exams.component';
import { MockExamResultComponent, StudentMockExamsComponent } from './student-mock-exams.component';
import { AuthService } from '../../services/auth.service';
import { GradesService } from '../../services/grades.service';
import { ExamTemplate, MockExamDetail, MockExamResult, MockExamService, StudentMockExam } from '../../services/mock-exam.service';
import { TestService } from '../../services/test.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import en from '../../../../public/i18n/mock-exams/en.json';
import tr from '../../../../public/i18n/mock-exams/tr.json';

const TEMPLATE: ExamTemplate = {
  id: 1, code: 'lgs', name: 'LGS', wrongAnswersPerCorrect: 3, sourceReference: 'MEB', inUse: false,
  sessions: [{ id: 1, name: 'Sözel', durationSeconds: 4500, sections: [{ id: 1, name: 'Türkçe', questionCount: 20 }] }],
};

function detail(overrides: Partial<MockExamDetail> = {}): MockExamDetail {
  return {
    id: 5, name: 'Deneme', examTemplateId: 1, templateName: 'LGS', gradeId: 8, gradeName: '8. Sınıf', publishedAt: null,
    sessions: [{ id: 1, name: 'Sözel', durationSeconds: 4500, worksheetId: 30, sections: [
      { sectionId: 1, groupName: null, name: 'Türkçe', requiredCount: 2, questionIds: [101, 102], questions: [{ id: 101, text: 'Birinci soru', imageUrl: null }, { id: 102, text: null, imageUrl: 'https://img.test/102.webp' }] },
      { sectionId: 2, groupName: 'Sosyal', name: 'Tarih', requiredCount: 1, questionIds: [103], questions: [{ id: 103, text: 'Üçüncü', imageUrl: null }] },
    ] }],
    problems: [],
    ...overrides,
  };
}

describe('mock exam screens', () => {
  let service: MockedObject<MockExamService>;
  let tests: { startTest: ReturnType<typeof vi.fn> };
  let dialog: { open: ReturnType<typeof vi.fn> };
  let navigate: ReturnType<typeof vi.spyOn>;

  function setup(): void {
    service = {
      listTemplates: vi.fn().mockReturnValue(of([TEMPLATE])),
      saveTemplate: vi.fn().mockReturnValue(of(TEMPLATE)),
      listMine: vi.fn().mockReturnValue(of([{ id: 5, name: 'Deneme', templateName: 'LGS', gradeName: '8. Sınıf', publishedAt: null }])),
      create: vi.fn().mockReturnValue(of(detail())),
      get: vi.fn().mockReturnValue(of(detail())),
      setSectionQuestions: vi.fn().mockReturnValue(of(detail())),
      publish: vi.fn().mockReturnValue(of(detail({ publishedAt: '2026-11-04' }))),
      deleteDraft: vi.fn().mockReturnValue(of(undefined)),
      listForStudent: vi.fn().mockReturnValue(of([])),
      getResult: vi.fn(),
    } as unknown as MockedObject<MockExamService>;
    tests = { startTest: vi.fn().mockReturnValue(of({ instanceId: 77 })) };
    dialog = { open: vi.fn().mockReturnValue({ afterClosed: () => of(true) }) };

    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, translocoTestingModule({ langs: { 'mock-exams/tr': tr } })],
      providers: [
        provideRouter([]),
        { provide: MockExamService, useValue: service },
        { provide: TestService, useValue: tests },
        { provide: GradesService, useValue: { getGrades: () => of([{ id: 8, name: '8. Sınıf' }]) } },
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    // Uygulamada rota girdileri bileşene bağlanmaz: kimlik gerçekteki gibi rotadan okunmalı.
    TestBed.inject(ActivatedRoute).snapshot.params = { id: '5' };
  }

  function builder(exam = detail()) {
    service.get.mockReturnValue(of(exam));
    const fixture = TestBed.createComponent(MockExamBuilderComponent);
    fixture.detectChanges();
    // Bileşen MatDialogModule'ü kendi içe aktarır: sahte, bileşenin gördüğü örneğin üzerine kurulur.
    vi.spyOn(fixture.debugElement.injector.get(MatDialog), 'open').mockImplementation(dialog.open as never);
    return { fixture, component: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  beforeEach(setup);

  it('translations_HaveTheSameKeysInBothLanguages', () => {
    const keys = (node: object, prefix = ''): string[] => Object.entries(node).flatMap(([k, v]) =>
      typeof v === 'object' ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`]);

    expect(keys(en).sort()).toEqual(keys(tr).sort());
  });

  describe('list', () => {
    it('create_NeedsTemplateGradeAndName_ThenOpensTheBuilder', () => {
      const fixture = TestBed.createComponent(MockExamsComponent);
      const component = fixture.componentInstance;
      fixture.detectChanges();

      expect(component.canCreate()).toBe(false);
      component.create();
      expect(service.create).not.toHaveBeenCalled();

      component.templateId.set(1);
      component.gradeId.set(8);
      component.name.set('  Deneme 1 ');
      component.create();

      expect(service.create).toHaveBeenCalledWith(1, 'Deneme 1', 8);
      expect(navigate).toHaveBeenCalledWith(['/mock-exams', 5]);
    });

    it('templateCards_PickingOneShowsSessionsAndWhatIsMissing (#870)', () => {
      const fixture = TestBed.createComponent(MockExamsComponent);
      const component = fixture.componentInstance;
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;

      const card = root.querySelector<HTMLButtonElement>('[data-testid="me-template-card"]')!;
      expect(card.textContent).toContain('LGS');
      expect(card.textContent).toContain('20 soru · 1 oturum');
      expect(card.textContent).toContain('3 yanlış 1 doğruyu götürür');
      expect(root.querySelector('[data-testid="me-template-sessions"]')).toBeNull();

      card.click();
      fixture.detectChanges();
      expect(card.getAttribute('aria-checked')).toBe('true');
      const sessions = root.querySelector('[data-testid="me-template-sessions"]')!.textContent!.replace(/\s+/g, ' ');
      expect(sessions).toContain('1. oturum · Sözel · 75 dk');
      expect(sessions).toContain('Türkçe 0/20');
      expect(root.querySelector('[data-testid="me-missing"]')?.textContent).toContain('Deneme adı yaz.');

      component.name.set('Kasım');
      fixture.detectChanges();
      expect(root.querySelector('[data-testid="me-missing"]')?.textContent).toContain('Sınıf seç.');
      component.gradeId.set(8);
      fixture.detectChanges();
      expect(root.querySelector('[data-testid="me-missing"]')).toBeNull();
      expect(component.canCreate()).toBe(true);
    });

    it('create_Failure_SaysSoAndAllowsAnotherTry', () => {
      const fixture = TestBed.createComponent(MockExamsComponent);
      const component = fixture.componentInstance;
      service.create.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })));
      component.templateId.set(1);
      component.gradeId.set(8);
      component.name.set('x');

      component.create();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain(tr.list.createFailed);
      expect(component.creating()).toBe(false);
    });

    it('gradesFailure_SaysSoAndRetryLoadsEverythingAgain', () => {
      const grades = TestBed.inject(GradesService);
      const getGrades = vi.spyOn(grades, 'getGrades').mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })));
      const fixture = TestBed.createComponent(MockExamsComponent);
      fixture.detectChanges();
      expect(fixture.componentInstance.loadFailed()).toBe(true);

      fixture.componentInstance.load();

      expect(getGrades).toHaveBeenCalledTimes(2);
      expect(service.listTemplates).toHaveBeenCalledTimes(2);
      expect(fixture.componentInstance.loadFailed()).toBe(false);
      expect(fixture.componentInstance.grades().length).toBe(1);
    });

    it('whileLoading_DoesNotClaimThereAreNoExams', () => {
      service.listMine.mockReturnValue(NEVER);
      const fixture = TestBed.createComponent(MockExamsComponent);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).not.toContain(tr.list.empty);
    });

    it('showsDraftAndPublishedState', () => {
      const fixture = TestBed.createComponent(MockExamsComponent);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain(tr.draft);
    });
  });

  describe('builder', () => {
    it('audience_StartsClosedBecauseOpenMeansAllSchools', () => {
      const { component } = builder();

      component.publish();

      expect(service.publish).toHaveBeenCalledWith(5, false);
    });

    it('published_OffersAssigningEachSession', () => {
      const { el } = builder(detail({ publishedAt: '2026-11-04' }));

      expect(el.querySelector('.me-assign')?.getAttribute('href')).toBe('/test/30');
    });

    it('admin_IsNotSentToTheAssignPageItCannotOpen', () => {
      vi.spyOn(TestBed.inject(AuthService), 'hasRole').mockImplementation((role) => role === 'Admin');
      const { el } = builder(detail({ publishedAt: '2026-11-04' }));

      expect(el.querySelector('.me-assign')).toBeNull();
    });

    it('complete_AllowsPublishingWithTheChosenAudience', () => {
      const { fixture, component, el } = builder();
      expect((el.querySelector('.me-publish') as HTMLButtonElement).disabled).toBe(false);

      component.openToGrade.set(true);
      component.publish();
      fixture.detectChanges();

      expect(service.publish).toHaveBeenCalledWith(5, true);
      expect(el.querySelector('.me-publish')).toBeNull();
      expect(el.textContent).toContain(tr.published);
      expect(service.get).toHaveBeenCalledWith(5);
    });

    it('admin_MarksAPublishedOpenExamAsTheFreeTrial', () => {
      vi.spyOn(TestBed.inject(AuthService), 'hasRole').mockImplementation((role) => role === 'Admin');
      const published = detail({ publishedAt: '2026-11-04', openToGrade: true, isFreeTrial: false });
      service.setFreeTrial = vi.fn().mockReturnValue(of({ ...published, isFreeTrial: true }));
      const { fixture, component, el } = builder(published);
      expect(el.querySelector('[data-testid="me-free-trial-toggle"]')).not.toBeNull();

      component.setFreeTrial(published, true);
      fixture.detectChanges();

      expect(service.setFreeTrial).toHaveBeenCalledWith(5, true);
      expect(component.exam()?.isFreeTrial).toBe(true);
    });

    it('freeTrialToggle_IsHiddenFromTeachersAndClosedExams', () => {
      expect(builder(detail({ publishedAt: '2026-11-04', openToGrade: true })).el.querySelector('[data-testid="me-free-trial-toggle"]')).toBeNull();
      vi.spyOn(TestBed.inject(AuthService), 'hasRole').mockImplementation((role) => role === 'Admin');
      expect(builder(detail({ publishedAt: '2026-11-04', openToGrade: false })).el.querySelector('[data-testid="me-free-trial-toggle"]')).toBeNull();
    });

    it('wrongCount_BlocksPublishingAndNamesTheSubject', () => {
      const { component, el } = builder(detail({ problems: [{ code: 'WrongCount', section: 'Türkçe', required: 20, actual: 5 }] }));

      expect((el.querySelector('.me-publish') as HTMLButtonElement).disabled).toBe(true);
      component.publish();
      expect(service.publish).not.toHaveBeenCalled();
      expect(el.textContent).toContain('Türkçe');
      expect(el.textContent).toContain('20');
    });

    it('publishRefusedByServer_ShowsTheCurrentProblems', () => {
      const { fixture, component, el } = builder();
      service.publish.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { problems: [{ code: 'Unpublished', section: 'Tarih', questionId: 103 }] } })));

      component.publish();
      fixture.detectChanges();

      expect(el.textContent).toContain('#103');
      expect(component.busy()).toBe(false);
    });

    it('fullSection_CannotTakeMoreQuestions', () => {
      const { el } = builder();

      el.querySelectorAll<HTMLButtonElement>('.me-add').forEach((b) => expect(b.disabled).toBe(true));
    });

    it('addQuestions_SendsExistingAndNewAndBlocksUsedOnes', () => {
      const exam = detail();
      exam.sessions[0].sections[0].questionIds = [101];
      const { component } = builder(exam);
      dialog.open.mockReturnValue({ afterClosed: () => of([200]) });

      component.addQuestions(exam.sessions[0].sections[0]);

      expect(dialog.open.mock.calls[0][1].data.usedIds).toEqual([101, 103]);
      expect(dialog.open.mock.calls[0][1].data.remaining).toBe(1);
      expect(service.setSectionQuestions).toHaveBeenCalledWith(5, 1, [101, 200]);
    });

    it('addQuestions_Cancelled_SendsNothing', () => {
      const exam = detail();
      const { component } = builder(exam);
      dialog.open.mockReturnValue({ afterClosed: () => of(undefined) });

      component.addQuestions(exam.sessions[0].sections[0]);

      expect(service.setSectionQuestions).not.toHaveBeenCalled();
    });

    it('questions_CanBeToldApart_WithoutRunningRawHtml', () => {
      const exam = detail();
      exam.sessions[0].sections[0].questions[0].text = 'Metin <img src=x onerror="alert(1)">';
      const { el } = builder(exam);

      expect(el.textContent).toContain('Metin');
      expect(el.querySelector('.me-question-image')?.getAttribute('src')).toBe('https://img.test/102.webp');
      expect(el.querySelector('[onerror]')).toBeNull();
    });

    it('removeQuestion_WhileSaving_DoesNotUseTheStaleList', () => {
      const exam = detail();
      const { component } = builder(exam);
      service.setSectionQuestions.mockReturnValue(NEVER);

      component.removeQuestion(exam.sessions[0].sections[0], 101);
      component.removeQuestion(exam.sessions[0].sections[0], 102);

      expect(service.setSectionQuestions).toHaveBeenCalledTimes(1);
    });

    it('publishAndDelete_Declined_DoNothing', () => {
      const { component } = builder();
      dialog.open.mockReturnValue({ afterClosed: () => of(false) });

      component.publish();
      component.deleteDraft();

      expect(dialog.open).toHaveBeenCalledTimes(2);
      expect(service.publish).not.toHaveBeenCalled();
      expect(service.deleteDraft).not.toHaveBeenCalled();
    });

    it('dialog_RefusesMoreThanTheSubjectNeeds', () => {
      const component = createComponent(SectionQuestionsDialogComponent, {
        environmentInjector: TestBed.inject(EnvironmentInjector),
        elementInjector: Injector.create({ providers: [
          { provide: MAT_DIALOG_DATA, useValue: { title: 'Türkçe', usedIds: [], remaining: 1 } },
          { provide: MatDialogRef, useValue: { close: vi.fn() } },
        ] }),
      }).instance;

      component.selected.set([1]);
      expect(component.overLimit()).toBe(false);
      component.selected.set([1, 2]);
      expect(component.overLimit()).toBe(true);
    });

    it('removeQuestion_SendsTheRest', () => {
      const exam = detail();
      const { component } = builder(exam);

      component.removeQuestion(exam.sessions[0].sections[0], 101);

      expect(service.setSectionQuestions).toHaveBeenCalledWith(5, 1, [102]);
    });

    it.each([['TooManyQuestions'], ['QuestionUsedTwice'], ['QuestionNotUsable']])('serverRefusal_%s_ShowsTheReason', (code) => {
      const exam = detail();
      const { fixture, component, el } = builder(exam);
      service.setSectionQuestions.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: code } })));

      component.removeQuestion(exam.sessions[0].sections[0], 101);
      fixture.detectChanges();

      expect(el.textContent).toContain(tr.errors[code as keyof typeof tr.errors]);
      expect(component.busy()).toBe(false);
    });

    it('published_HidesEditing', () => {
      const { el } = builder(detail({ publishedAt: '2026-11-04' }));

      expect(el.querySelector('.me-add')).toBeNull();
      expect(el.querySelector('.me-delete')).toBeNull();
      expect(el.querySelector('.me-publish')).toBeNull();
    });

    it('deleteDraft_GoesBackToTheList', () => {
      const { component } = builder();

      component.deleteDraft();

      expect(service.deleteDraft).toHaveBeenCalledWith(5);
      expect(navigate).toHaveBeenCalledWith(['/mock-exams']);
    });

    it('loadFailure_SaysSo', () => {
      service.get.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
      const fixture = TestBed.createComponent(MockExamBuilderComponent);
        fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain(tr.builder.loadFailed);
    });
  });

  describe('student', () => {
    const exam: StudentMockExam = {
      id: 5, name: 'Deneme', templateName: 'LGS', sessions: [
        { name: 'Sözel', worksheetId: 30, durationSeconds: 4500, questionCount: 50, status: 'Finished', instanceId: 9, canStart: true },
        { name: 'Sayısal', worksheetId: 31, durationSeconds: 4800, questionCount: 40, status: 'NotStarted', instanceId: null, canStart: true },
      ],
    };

    function list(exams: StudentMockExam[] = [exam]) {
      service.listForStudent.mockReturnValue(of(exams));
      const fixture = TestBed.createComponent(StudentMockExamsComponent);
      fixture.detectChanges();
      return { fixture, component: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    it('notStarted_StartsTheSessionAndOpensThePlayer', () => {
      const { component } = list();

      component.start(exam.sessions[1]);

      expect(tests.startTest).toHaveBeenCalledWith(31);
      expect(navigate).toHaveBeenCalledWith(['/testsolve', 77]);
    });

    it('inProgress_OpensItWithoutStartingAgain', () => {
      const { component } = list();

      component.start({ ...exam.sessions[1], status: 'InProgress', instanceId: 12 });

      expect(tests.startTest).not.toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith(['/testsolve', 12]);
    });

    it('startFailure_SaysSo', () => {
      const { fixture, component, el } = list();
      tests.startTest.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 403 })));

      component.start(exam.sessions[1]);
      fixture.detectChanges();

      expect(el.textContent).toContain(tr.student.startFailed);
    });

    it('planLimit_LeavesTheMessageToTheUpgradeDialog', () => {
      const { fixture, component } = list();
      tests.startTest.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 429, error: { code: 'entitlement.limitReached', feature: 'mock-exam' } })));

      component.start(exam.sessions[1]);
      fixture.detectChanges();

      expect(component.startFailed()).toBe(false);
    });

    it('finishedSession_HasNoStartButtonAndOffersTheResult', () => {
      const { el } = list();

      expect(el.querySelectorAll('.me-start').length).toBe(1);
      expect(el.querySelector('.me-result-link')).not.toBeNull();
    });

    it('nothingFinished_OffersNoResult', () => {
      const { el } = list([{ ...exam, sessions: [exam.sessions[1]] }]);

      expect(el.querySelector('.me-result-link')).toBeNull();
    });

    it('sessionNotAssigned_CannotBeStarted', () => {
      const { el } = list([{ ...exam, sessions: [{ ...exam.sessions[1], canStart: false }] }]);

      expect(el.querySelector('.me-start')).toBeNull();
      expect(el.textContent).toContain(tr.student.notAssigned);
    });

    it('noExams_ExplainsWhatAMockExamIsAndOffersNextSteps', () => {
      const { el } = list([]);

      const empty = el.querySelector('[data-test="mock-exams-empty"]')!;
      expect(empty.textContent).toContain(tr.student.emptyTitle);
      expect(empty.textContent).toContain(tr.student.empty);
      const links = Array.from(empty.querySelectorAll('a')).map((a) => a.getAttribute('href'));
      expect(links).toEqual(['/dashboard', '/score-calculator']);
    });
  });

  describe('result', () => {
    const result: MockExamResult = {
      id: 5, name: 'Deneme', templateName: 'LGS', wrongAnswersPerCorrect: 3, complete: false, correct: 15, wrong: 3, blank: 2, net: 14,
      sections: [
        { groupName: null, name: 'Türkçe', questionCount: 20, correct: 15, wrong: 3, blank: 2, net: 14, pending: false },
        { groupName: null, name: 'Matematik', questionCount: 20, correct: 0, wrong: 0, blank: 0, net: 0, pending: true },
      ],
    };

    function view(value: MockExamResult = result) {
      service.getResult.mockReturnValue(of(value));
      const fixture = TestBed.createComponent(MockExamResultComponent);
        fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('showsCorrectWrongBlankNetPerSubjectAndTotal', () => {
      const el = view();
      const turkish = Array.from(el.querySelectorAll('tbody tr')).find((r) => r.textContent?.includes('Türkçe'))!;

      expect(Array.from(turkish.querySelectorAll('td')).map((c) => c.textContent?.trim())).toEqual(['15', '3', '2', '14']);
      expect(el.querySelector('.me-total')?.textContent).toContain('14');
    });

    it('unfinishedSession_ShowsNoNumbersAndWarns', () => {
      const el = view();
      const math = Array.from(el.querySelectorAll('tbody tr')).find((r) => r.textContent?.includes('Matematik'))!;

      expect(math.textContent).toContain(tr.result.pending);
      expect(el.textContent).toContain(tr.result.incomplete);
    });

    it('completeResult_ShowsTheRankAmongTakers_issue1094', () => {
      const el = view({ ...result, complete: true, ranking: { takers: 40, rank: 3, topPercent: 8 } });

      expect(el.querySelector('[data-testid="mock-rank"]')?.textContent?.trim()).toBe('40 öğrenci çözdü, sen 3. sıradasın (ilk %8).');
      expect(el.textContent).toContain(tr.result.rankAsOf);
    });

    it('fewTakers_ShowsOnlyTheCount_issue1094', () => {
      expect(view({ ...result, complete: true, ranking: { takers: 3, rank: null, topPercent: null } })
        .querySelector('[data-testid="mock-rank"]')?.textContent).toContain('Şu ana kadar 3 öğrenci çözdü');
    });

    it('noRanking_ShowsNoRankLine_issue1094', () => {
      expect(view().querySelector('[data-testid="mock-rank"]')).toBeNull();
    });

    it('questions_ShowTheStudentsOutcomeAndTheTakersSuccess_issue1094', () => {
      const el = view({
        ...result, complete: true, questions: [
          { groupName: null, sectionName: 'Türkçe', number: 1, outcome: 'correct', stats: { answered: 12, successPercent: 75, averageSeconds: 40 } },
          { groupName: null, sectionName: 'Türkçe', number: 2, outcome: 'blank', stats: { answered: 2, successPercent: null, averageSeconds: null } },
        ],
      });

      const block = el.querySelector('[data-testid="mock-questions"]')!;
      expect(block.querySelector('summary')?.textContent).toContain('Soru bazında (2 soru)');
      const rows = Array.from(block.querySelectorAll('tbody tr')).map((r) => Array.from(r.querySelectorAll('th, td')).map((c) => c.textContent?.trim()));
      expect(rows).toEqual([
        ['Türkçe', '1', tr.result.questions.correct, '%75 doğru'],
        ['Türkçe', '2', tr.result.questions.blank, tr.result.questions.few],
      ]);
    });

    it('noQuestions_ShowsNoQuestionBlock_issue1094', () => {
      expect(view().querySelector('[data-testid="mock-questions"]')).toBeNull();
    });

    // #1446: kendi geçmişiyle kıyas ve konu bazında kayıp.
    const complete: MockExamResult = {
      ...result, complete: true, net: 14, wrong: 3,
      sections: [result.sections[0], { groupName: null, name: 'Matematik', questionCount: 20, correct: 10, wrong: 0, blank: 10, net: 10, pending: false }],
      previous: {
        id: 4, name: 'Deneme 4', finishedAt: '2026-12-01T10:00:00Z', net: 11,
        sections: [
          { groupName: null, name: 'Türkçe', questionCount: 20, correct: 12, wrong: 3, blank: 5, net: 11, pending: false },
          { groupName: null, name: 'Matematik', questionCount: 20, correct: 10, wrong: 0, blank: 10, net: 10, pending: false },
        ],
      },
      history: [
        { id: 3, name: 'Deneme 3', finishedAt: '2026-11-20T10:00:00Z', net: 9 },
        { id: 4, name: 'Deneme 4', finishedAt: '2026-12-01T10:00:00Z', net: 11 },
        { id: 5, name: 'Deneme', finishedAt: '2026-12-14T10:00:00Z', net: 14 },
      ],
      questions: [
        { groupName: null, sectionName: 'Türkçe', number: 1, outcome: 'wrong', stats: null, topicId: 7, topicName: 'Paragraf', subjectId: 1 },
        { groupName: null, sectionName: 'Matematik', number: 1, outcome: 'blank', stats: null, topicId: 8, topicName: 'Kesirler', subjectId: 2 },
        { groupName: null, sectionName: 'Matematik', number: 2, outcome: 'blank', stats: null, topicId: 8, topicName: 'Kesirler', subjectId: 2 },
        { groupName: null, sectionName: 'Matematik', number: 3, outcome: 'wrong', stats: null, topicId: null, topicName: null, subjectId: null },
        { groupName: null, sectionName: 'Türkçe', number: 2, outcome: 'correct', stats: null, topicId: 7, topicName: 'Paragraf', subjectId: 1 },
      ],
    };

    it('previousAttempt_ShowsTheChangeAndPersonalBest_issue1446', () => {
      const el = view(complete);

      const banner = el.querySelector('[data-testid="mock-self-compare"]')!;
      expect(banner.textContent).toContain('+3 net');
      expect(banner.textContent).toContain('Deneme 4');
      expect(banner.textContent).toContain('son 3 denemenin en iyisi');
      expect(banner.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
      const turkish = Array.from(el.querySelectorAll('tbody tr')).find((r) => r.textContent?.includes('Türkçe'))!;
      expect(turkish.querySelector('.me-delta--up')?.textContent?.trim()).toBe('↑ +3');
      const math = Array.from(el.querySelectorAll('tbody tr')).find((r) => r.textContent?.includes('Matematik'))!;
      expect(math.querySelector('.me-delta')?.textContent?.trim()).toBe(tr.result.self.same);
    });

    it('noPreviousAttempt_HidesTheComparison_issue1446', () => {
      const el = view({ ...complete, previous: null, history: [] });
      expect(el.querySelector('[data-testid="mock-self-compare"]')).toBeNull();
      expect(el.textContent).not.toContain(tr.result.self.column);
    });

    it('lostTopics_OrderedByLostNetAndLinkToPractice_issue1446', () => {
      const el = view(complete);

      const items = Array.from(el.querySelectorAll('[data-testid="mock-lost-topics"] .me-lost__item'));
      expect(items.map((i) => i.querySelector('strong')?.textContent)).toEqual(['Kesirler', 'Paragraf']);
      expect(items[0].querySelector('.me-lost__net')?.textContent).toContain('2');
      expect(items[1].querySelector('.me-lost__net')?.textContent).toMatch(/1[.,]33/);
      expect(items[0].getAttribute('href')).toBe('/practice?subjectId=2&topicId=8');
      expect(el.querySelector('[data-testid="mock-wrong-cost"]')?.textContent).toContain('3 yanlışın 1 net götürdü');
    });

    it('showsTheWrongAnswerRule', () => {
      expect(view().textContent).toContain(tr.result.rule.replace('{{count}}', '3'));
    });
  });

  describe('templates', () => {
    function view() {
      const fixture = TestBed.createComponent(ExamTemplatesComponent);
      fixture.detectChanges();
      return { fixture, component: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    it('newTemplate_CannotBeSavedUntilComplete', () => {
      const { component } = view();

      component.draft.set(component.newTemplate());
      expect(component.canSave()).toBe(false);
      component.save();
      expect(service.saveTemplate).not.toHaveBeenCalled();

      component.change({ code: 'x', name: 'X' });
      component.changeSession(0, { name: 'Tek' });
      component.changeSection(0, 0, { name: 'Ders', questionCount: 5 });
      expect(component.canSave()).toBe(true);

      component.save();
      expect(service.saveTemplate.mock.calls[0][0].sessions[0].sections[0]).toEqual({ name: 'Ders', questionCount: 5 });
      expect(component.draft()).toBeNull();
    });

    it('addSessionAndSubject_ExtendTheForm', () => {
      const { component } = view();
      component.draft.set(component.newTemplate());

      component.addSection(0);
      component.addSession();

      expect(component.draft()!.sessions.length).toBe(2);
      expect(component.draft()!.sessions[0].sections.length).toBe(2);
    });

    it('emptyOrPartialNumbers_CannotBeSaved', () => {
      const { component } = view();
      component.edit(TEMPLATE);
      expect(component.canSave()).toBe(true);

      component.change({ wrongAnswersPerCorrect: component.toNumber(null) });
      expect(component.canSave()).toBe(false);
      component.change({ wrongAnswersPerCorrect: 0 });
      expect(component.canSave()).toBe(true);
      component.change({ wrongAnswersPerCorrect: 11 });
      expect(component.canSave()).toBe(false);
      component.change({ wrongAnswersPerCorrect: 3 });

      component.changeSession(0, { durationSeconds: 33.33 * 60 });
      expect(component.canSave()).toBe(false);
    });

    it('extraBlankRows_CanBeRemoved', () => {
      const { component } = view();
      component.edit(TEMPLATE);
      component.addSection(0);
      component.addSession();
      expect(component.canSave()).toBe(false);

      component.removeSection(0, 1);
      component.removeSession(1);

      expect(component.canSave()).toBe(true);
    });

    it('startNew_ClearsTheOldError', () => {
      const { component } = view();
      component.errorKey.set('Failed');

      component.startNew();

      expect(component.errorKey()).toBeNull();
      expect(component.draft()).not.toBeNull();
    });

    it('editingACopy_DoesNotChangeTheList', () => {
      const { component } = view();

      component.edit(TEMPLATE);
      component.change({ name: 'Başka' });

      expect(component.templates()[0].name).toBe('LGS');
    });

    it('templateInUse_OpensReadOnlyWithItsUsage', () => {
      service.listTemplates.mockReturnValue(of([{ ...TEMPLATE, inUse: true, mockExamCount: 3 }]));
      const { fixture, component, el } = view();
      expect(el.querySelector('.et-lock')?.textContent).toContain(tr.templates.locked);

      (el.querySelector('.et-item') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(component.draft()).toBeNull();
      expect(el.querySelector('[data-test="template-form"]')).toBeNull();
      const panel = el.querySelector('[data-test="template-readonly"]')!;
      expect(panel.textContent).toContain('3 denemede kullanılıyor');
      expect(panel.querySelectorAll('input').length).toBe(0);
      expect(el.querySelector('.et-item')!.getAttribute('aria-current')).toBe('true');
    });

    it('officialTemplate_IsLocked_CopyOpensANewTemplateToEdit_issue917', () => {
      service.listTemplates.mockReturnValue(of([{ ...TEMPLATE, isOfficial: true }]));
      const { fixture, component, el } = view();
      expect(el.querySelector('[data-test="template-official"]')?.textContent).toContain(tr.templates.official);

      (el.querySelector('.et-item') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(component.draft()).toBeNull();
      expect(el.querySelector('[data-test="template-readonly"]')?.textContent).toContain(tr.templates.officialNote);

      (el.querySelector('[data-test="template-copy"]') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(component.selectedId()).toBe('new');
      const copy = component.draft()!;
      expect(copy.id).toBeUndefined();
      expect(copy.code).toBe('lgs-kopya');
      expect(copy.name).toBe('LGS (kopya)');
      expect(copy.sessions[0].sections[0]).toEqual({ groupName: undefined, name: 'Türkçe', questionCount: 20 });
      expect(el.querySelector('[data-test="template-form"]')).not.toBeNull();
    });

    it('selectedRow_IsHighlightedAndOpensTheForm', () => {
      const { fixture, el } = view();

      (el.querySelector('.et-item') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(el.querySelector('.et-item')!.classList).toContain('et-item--selected');
      expect(el.querySelector('[data-test="template-form"]')).not.toBeNull();
    });

    it('changedTotal_WarnsAgainstTheSavedTemplate', () => {
      const { fixture, component, el } = view();
      component.edit(TEMPLATE);
      fixture.detectChanges();
      expect(el.querySelector('[data-test="template-total"]')!.textContent).toContain('Toplam 20 / 20');
      expect(el.querySelector('[data-test="template-total-warning"]')).toBeNull();

      component.changeSection(0, 0, { questionCount: 18 });
      fixture.detectChanges();

      expect(el.querySelector('[data-test="template-total"]')!.textContent).toContain('Toplam 18 / 20');
      expect(el.querySelector('[data-test="template-total-warning"]')).not.toBeNull();
      expect(el.querySelector('[data-test="session-total"]')!.textContent).toContain('18');
    });

    it('newTemplate_ShowsOnlyItsOwnTotal', () => {
      const { fixture, component, el } = view();
      component.startNew();
      component.changeSection(0, 0, { questionCount: component.toNumber('') });
      fixture.detectChanges();

      expect(el.querySelector('[data-test="template-total"]')!.textContent).toContain('Toplam 0 soru');
      expect(el.querySelector('[data-test="template-total-warning"]')).toBeNull();
    });

    it('saveRefused_ShowsTheReasonAndKeepsTheForm', () => {
      const { fixture, component, el } = view();
      service.saveTemplate.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'TemplateCodeTaken' } })));
      component.edit(TEMPLATE);

      component.save();
      fixture.detectChanges();

      expect(el.textContent).toContain(tr.errors.TemplateCodeTaken);
      expect(component.draft()).not.toBeNull();
    });
  });
});
